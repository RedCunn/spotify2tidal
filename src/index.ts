import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import {
  getAllAlbumTracks,
  getAllFollowedArtists,
  getAllPlaylistTracks,
  getAllUserPlaylists,
  getAllUserSavedAlbums,
} from "./helpers/spotify.helper";
import {
  getCachedSpotifyTransferItems,
  getTransferCacheStatus,
  getUntransferredSpotifyItems,
  markSpotifyTransferItemsTransferred,
  upsertSpotifyTransferItems,
} from "./helpers/transfer-cache.helper";
import {
  transferSelectedAlbums,
  transferSelectedArtists,
  transferSelectedPlaylists,
} from "./migration.manager";
import { SpotifyPlaylist, SpotifySavedAlbum, SpotifyArtist } from "./types/spotify.types";

interface EnvConfig {
  SPOTIFY_CLIENT_ID?: string;
  SPOTIFY_CLIENT_SECRET?: string;
  SPOTIFY_REDIRECT_URI?: string;
  TIDAL_CLIENT_ID?: string;
  TIDAL_CLIENT_SECRET?: string;
  TIDAL_REDIRECT_URI?: string;
  TIDAL_COUNTRY_CODE?: string;
  TIDAL_USER_ID?: string;
}

interface OAuthSessionData {
  accessToken: string;
  expiresAt: number;
  refreshToken: string;
}

interface TidalSessionData extends OAuthSessionData {
  countryCode?: string;
  userId: string;
}

interface PendingPkceState {
  codeVerifier: string;
}

interface TransferRequestBody {
  itemIds?: string[];
  type?: "albums" | "artists" | "playlists";
}

type TransferType = "albums" | "artists" | "playlists";

interface TidalProfileResponse {
  countryCode?: string;
  userId: number | string;
}

interface TidalOpenApiUserResponse {
  data?: {
    id?: number | string;
    attributes?: {
      countryCode?: string;
    };
  };
}

interface TidalJwtPayload {
  countryCode?: string;
  sub?: string;
  userId?: string | number;
}

interface TransferJobLogEntry {
  detail: string;
  message: string;
  payload?: unknown;
  timestamp: string;
}

interface TransferJobProgress {
  completedSteps: number;
  detail: string;
  percent: number;
  phase: string;
  totalSteps: number;
}

interface TransferJobSnapshot {
  createdAt: string;
  error?: string;
  id: string;
  logs: TransferJobLogEntry[];
  progress: TransferJobProgress;
  result?: unknown;
  status: "queued" | "running" | "cancelling" | "cancelled" | "completed" | "failed";
  type: "albums" | "artists" | "playlists";
  updatedAt: string;
}

const getSpotifyTransferItemId = (item: SpotifyPlaylist | SpotifySavedAlbum | SpotifyArtist): string => {
  if ("album" in item) {
    return item.album.id;
  }

  return item.id;
};

const upsertSpotifyTransferCache = (
  type: TransferType,
  items: SpotifyPlaylist[] | SpotifySavedAlbum[] | SpotifyArtist[],
): void => {
  upsertSpotifyTransferItems(type, items, getSpotifyTransferItemId);
};

const loadAllSpotifyCollections = async (spotifyAccessToken: string): Promise<{
  albums: SpotifySavedAlbum[];
  artists: SpotifyArtist[];
  playlists: SpotifyPlaylist[];
}> => {
  const [playlists, albums, artists] = await Promise.all([
    getAllUserPlaylists(spotifyAccessToken),
    getAllUserSavedAlbums(spotifyAccessToken),
    getAllFollowedArtists(spotifyAccessToken),
  ]);

  upsertSpotifyTransferCache("playlists", playlists);
  upsertSpotifyTransferCache("albums", albums);
  upsertSpotifyTransferCache("artists", artists);

  return {
    albums,
    artists,
    playlists,
  };
};

const getCachedSpotifyCollections = (): {
  albums: SpotifySavedAlbum[];
  artists: SpotifyArtist[];
  playlists: SpotifyPlaylist[];
} => {
  return {
    albums: getCachedSpotifyTransferItems<SpotifySavedAlbum>("albums"),
    artists: getCachedSpotifyTransferItems<SpotifyArtist>("artists"),
    playlists: getCachedSpotifyTransferItems<SpotifyPlaylist>("playlists"),
  };
};

const PUBLIC_DIR = resolve(process.cwd(), "public");
const ENV_PATH = resolve(process.cwd(), ".env");
const SPOTIFY_SCOPES = ["playlist-read-private", "user-library-read", "user-follow-read"];
const TIDAL_SCOPES = ["collection.read", "collection.write", "playlists.write", "search.read", "user.read"];
const spotifySessions = new Map<string, OAuthSessionData>();
const tidalSessions = new Map<string, TidalSessionData>();
const tidalPendingAuth = new Map<string, PendingPkceState>();
const transferJobs = new Map<string, TransferJobSnapshot>();

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

const parseEnvFile = (filePath: string): EnvConfig => {
  if (!existsSync(filePath)) {
    return {};
  }

  const content = readFileSync(filePath, "utf8");
  const env: Record<string, string> = {};

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();

    if (!line || line.startsWith("#")) {
      continue;
    }

    const separatorIndex = line.indexOf("=");

    if (separatorIndex === -1) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    const value = line
      .slice(separatorIndex + 1)
      .trim()
      .replace(/^"(.*)"$/, "$1");

    env[key] = value;
  }

  return env;
};

const env = parseEnvFile(ENV_PATH);

const getSpotifyRedirectUrl = (): URL => {
  if (!env.SPOTIFY_REDIRECT_URI) {
    throw new Error("SPOTIFY_REDIRECT_URI is not configured in .env");
  }

  return new URL(env.SPOTIFY_REDIRECT_URI);
};

const getTidalRedirectUrl = (): URL => {
  if (!env.TIDAL_REDIRECT_URI) {
    throw new Error("TIDAL_REDIRECT_URI is not configured in .env");
  }

  return new URL(env.TIDAL_REDIRECT_URI);
};

const sendJson = (response: ServerResponse, statusCode: number, body: unknown): void => {
  response.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
};

const sendText = (response: ServerResponse, statusCode: number, body: string): void => {
  response.writeHead(statusCode, { "Content-Type": "text/plain; charset=utf-8" });
  response.end(body);
};

const readCookie = (request: IncomingMessage, name: string): string | null => {
  const cookieHeader = request.headers.cookie;

  if (!cookieHeader) {
    return null;
  }

  for (const cookie of cookieHeader.split(";")) {
    const [rawKey, ...rawValue] = cookie.trim().split("=");

    if (rawKey === name) {
      return decodeURIComponent(rawValue.join("="));
    }
  }

  return null;
};

const writeCookie = (response: ServerResponse, name: string, value: string): void => {
  const existingHeader = response.getHeader("Set-Cookie");
  const cookie = `${name}=${encodeURIComponent(value)}; HttpOnly; Path=/; SameSite=Lax`;

  if (!existingHeader) {
    response.setHeader("Set-Cookie", cookie);
    return;
  }

  const cookies = Array.isArray(existingHeader) ? existingHeader : [String(existingHeader)];
  response.setHeader("Set-Cookie", [...cookies, cookie]);
};

const clearCookie = (response: ServerResponse, name: string): void => {
  const existingHeader = response.getHeader("Set-Cookie");
  const cookie = `${name}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;

  if (!existingHeader) {
    response.setHeader("Set-Cookie", cookie);
    return;
  }

  const cookies = Array.isArray(existingHeader) ? existingHeader : [String(existingHeader)];
  response.setHeader("Set-Cookie", [...cookies, cookie]);
};

const readJsonBody = async <TBody>(request: IncomingMessage): Promise<TBody> => {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    return {} as TBody;
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as TBody;
};

const serveFile = (response: ServerResponse, filePath: string): void => {
  const extension = extname(filePath);
  const contentType = MIME_TYPES[extension] ?? "application/octet-stream";
  const fileContent = readFileSync(filePath);
  response.writeHead(200, { "Content-Type": contentType });
  response.end(fileContent);
};

const servePublicAsset = (response: ServerResponse, pathname: string): void => {
  const safePath = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  const filePath = resolve(join(PUBLIC_DIR, safePath));

  if (!filePath.startsWith(PUBLIC_DIR) || !existsSync(filePath)) {
    sendText(response, 404, "Not found");
    return;
  }

  serveFile(response, filePath);
};

const sendIndexHtml = (response: ServerResponse): void => {
  serveFile(response, resolve(PUBLIC_DIR, "index.html"));
};

const toTransferPercent = (completedSteps: number, totalSteps: number): number => {
  if (totalSteps <= 0) {
    return 0;
  }

  return Math.max(0, Math.min(100, Math.round((completedSteps / totalSteps) * 100)));
};

const createTransferJob = (type: "albums" | "artists" | "playlists"): TransferJobSnapshot => {
  const timestamp = new Date().toISOString();

  return {
    createdAt: timestamp,
    id: randomUUID(),
    logs: [],
    progress: {
      completedSteps: 0,
      detail: "Queued",
      percent: 0,
      phase: type,
      totalSteps: 0,
    },
    status: "queued",
    type,
    updatedAt: timestamp,
  };
};

const updateTransferJob = (
  jobId: string,
  updater: (job: TransferJobSnapshot) => TransferJobSnapshot,
): void => {
  const currentJob = transferJobs.get(jobId);

  if (!currentJob) {
    return;
  }

  transferJobs.set(jobId, updater(currentJob));
};

const isTransferJobStopping = (jobId: string): boolean => {
  const transferJob = transferJobs.get(jobId);
  return transferJob?.status === "cancelling" || transferJob?.status === "cancelled";
};

const exchangeSpotifyCode = async (code: string): Promise<OAuthSessionData> => {
  if (!env.SPOTIFY_CLIENT_ID || !env.SPOTIFY_CLIENT_SECRET || !env.SPOTIFY_REDIRECT_URI) {
    throw new Error("Spotify OAuth credentials are missing in .env");
  }

  const basicAuth = Buffer.from(
    `${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`,
    "utf8",
  ).toString("base64");

  const body = new URLSearchParams({
    code,
    grant_type: "authorization_code",
    redirect_uri: env.SPOTIFY_REDIRECT_URI,
  });

  const response = await fetch("https://accounts.spotify.com/api/token", {
    body,
    headers: {
      Authorization: `Basic ${basicAuth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(`Spotify token exchange failed with status ${response.status}`);
  }

  const tokenResponse = (await response.json()) as {
    access_token: string;
    expires_in: number;
    refresh_token?: string;
  };

  if (!tokenResponse.refresh_token) {
    throw new Error("Spotify token exchange did not return a refresh token");
  }

  return {
    accessToken: tokenResponse.access_token,
    expiresAt: Date.now() + tokenResponse.expires_in * 1000 - 60_000,
    refreshToken: tokenResponse.refresh_token,
  };
};

const refreshSpotifyToken = async (session: OAuthSessionData): Promise<OAuthSessionData> => {
  if (!env.SPOTIFY_CLIENT_ID || !env.SPOTIFY_CLIENT_SECRET) {
    throw new Error("Spotify OAuth credentials are missing in .env");
  }

  const basicAuth = Buffer.from(
    `${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`,
    "utf8",
  ).toString("base64");

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: session.refreshToken,
  });

  const response = await fetch("https://accounts.spotify.com/api/token", {
    body,
    headers: {
      Authorization: `Basic ${basicAuth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(`Spotify token refresh failed with status ${response.status}`);
  }

  const tokenResponse = (await response.json()) as {
    access_token: string;
    expires_in: number;
    refresh_token?: string;
  };

  return {
    accessToken: tokenResponse.access_token,
    expiresAt: Date.now() + tokenResponse.expires_in * 1000 - 60_000,
    refreshToken: tokenResponse.refresh_token ?? session.refreshToken,
  };
};

const createPkceVerifier = (): string => {
  return randomBytes(48)
    .toString("base64url")
    .replace(/=/g, "");
};

const createPkceChallenge = (verifier: string): string => {
  return createHash("sha256").update(verifier).digest("base64url");
};

const decodeJwtPayload = (token: string): TidalJwtPayload | null => {
  const parts = token.split(".");

  if (parts.length < 2) {
    return null;
  }

  try {
    const payload = parts[1]
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(parts[1].length / 4) * 4, "=");

    return JSON.parse(Buffer.from(payload, "base64").toString("utf8")) as TidalJwtPayload;
  } catch {
    return null;
  }
};

const fetchTidalProfile = async (accessToken: string): Promise<TidalProfileResponse> => {
  const profileEndpoints: Array<{
    endpoint: string;
    kind: "legacy" | "openapi";
  }> = [
    {
      endpoint: "https://openapi.tidal.com/v2/users/me",
      kind: "openapi",
    },
    {
      endpoint: "https://login.tidal.com/oauth2/me",
      kind: "legacy",
    },
    {
      endpoint: "https://auth.tidal.com/v1/oauth2/me",
      kind: "legacy",
    },
  ];

  let lastErrorMessage = "TIDAL profile request failed";
  const jwtPayload = decodeJwtPayload(accessToken);
  const derivedUserId = jwtPayload?.userId ?? jwtPayload?.sub;
  console.log("[TIDAL auth] decoded token profile hints", {
    countryCode: jwtPayload?.countryCode,
    hasDerivedUserId: derivedUserId !== undefined,
    userId: derivedUserId,
  });

  for (const { endpoint, kind } of profileEndpoints) {
    console.log("[TIDAL auth] fetching profile", { endpoint, kind });
    const response = await fetch(endpoint, {
      headers: {
        Accept: kind === "openapi" ? "application/vnd.api+json" : "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (response.ok) {
      const rawProfile = (await response.json()) as TidalProfileResponse | TidalOpenApiUserResponse;
      const profile =
        kind === "openapi"
          ? {
              countryCode: (rawProfile as TidalOpenApiUserResponse).data?.attributes?.countryCode,
              userId: (rawProfile as TidalOpenApiUserResponse).data?.id ?? "",
            }
          : (rawProfile as TidalProfileResponse);

      if (profile.userId === "") {
        console.warn("[TIDAL auth] profile response did not include user id", {
          endpoint,
          kind,
          rawProfile,
        });
        continue;
      }

      console.log("[TIDAL auth] profile response", {
        countryCode: profile.countryCode,
        endpoint,
        kind,
        userId: profile.userId,
      });
      return profile;
    }

    let details = "";

    try {
      details = await response.text();
    } catch {
      details = "";
    }

    lastErrorMessage =
      details.trim().length > 0
        ? `TIDAL profile request failed with status ${response.status}: ${details}`
        : `TIDAL profile request failed with status ${response.status}`;
    console.warn("[TIDAL auth] profile request failed", {
      details,
      endpoint,
      kind,
      status: response.status,
    });

    if (response.status === 403 && derivedUserId) {
      console.log("[TIDAL auth] falling back to JWT user id after 403", {
        countryCode: jwtPayload?.countryCode,
        userId: derivedUserId,
      });
      return {
        countryCode: jwtPayload?.countryCode,
        userId: derivedUserId,
      };
    }
  }

  if (derivedUserId) {
    console.log("[TIDAL auth] falling back to JWT user id", {
      countryCode: jwtPayload?.countryCode ?? env.TIDAL_COUNTRY_CODE,
      userId: derivedUserId,
    });
    return {
      countryCode: jwtPayload?.countryCode ?? env.TIDAL_COUNTRY_CODE,
      userId: derivedUserId,
    };
  }

  if (env.TIDAL_USER_ID) {
    console.log("[TIDAL auth] falling back to env TIDAL_USER_ID", {
      countryCode: env.TIDAL_COUNTRY_CODE,
      userId: env.TIDAL_USER_ID,
    });
    return {
      countryCode: env.TIDAL_COUNTRY_CODE,
      userId: env.TIDAL_USER_ID,
    };
  }

  console.warn("[TIDAL auth] no TIDAL user id found, falling back to 'me'", {
    lastErrorMessage,
  });
  return {
    countryCode: env.TIDAL_COUNTRY_CODE,
    userId: "me",
  };
};

const exchangeTidalCode = async (code: string, codeVerifier: string): Promise<TidalSessionData> => {
  if (!env.TIDAL_CLIENT_ID || !env.TIDAL_REDIRECT_URI) {
    throw new Error("TIDAL OAuth credentials are missing in .env");
  }

  const body = new URLSearchParams({
    client_id: env.TIDAL_CLIENT_ID,
    code,
    code_verifier: codeVerifier,
    grant_type: "authorization_code",
    redirect_uri: env.TIDAL_REDIRECT_URI,
  });

  const response = await fetch("https://auth.tidal.com/v1/oauth2/token", {
    body,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(`TIDAL token exchange failed with status ${response.status}`);
  }

  const tokenResponse = (await response.json()) as {
    access_token: string;
    expires_in: number;
    refresh_token?: string;
  };

  if (!tokenResponse.refresh_token) {
    throw new Error("TIDAL token exchange did not return a refresh token");
  }

  const profile = await fetchTidalProfile(tokenResponse.access_token);
  console.log("[TIDAL auth] session created", {
    countryCode: profile.countryCode ?? env.TIDAL_COUNTRY_CODE,
    userId: profile.userId,
  });

  return {
    accessToken: tokenResponse.access_token,
    countryCode: profile.countryCode ?? env.TIDAL_COUNTRY_CODE,
    expiresAt: Date.now() + tokenResponse.expires_in * 1000 - 60_000,
    refreshToken: tokenResponse.refresh_token,
    userId: String(profile.userId),
  };
};

const refreshTidalToken = async (session: TidalSessionData): Promise<TidalSessionData> => {
  if (!env.TIDAL_CLIENT_ID) {
    throw new Error("TIDAL client id is missing in .env");
  }

  const body = new URLSearchParams({
    client_id: env.TIDAL_CLIENT_ID,
    grant_type: "refresh_token",
    refresh_token: session.refreshToken,
  });

  const response = await fetch("https://auth.tidal.com/v1/oauth2/token", {
    body,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(`TIDAL token refresh failed with status ${response.status}`);
  }

  const tokenResponse = (await response.json()) as {
    access_token: string;
    expires_in: number;
    refresh_token?: string;
  };

  return {
    ...session,
    accessToken: tokenResponse.access_token,
    expiresAt: Date.now() + tokenResponse.expires_in * 1000 - 60_000,
    refreshToken: tokenResponse.refresh_token ?? session.refreshToken,
  };
};

const getAuthorizedSpotifyAccessToken = async (
  request: IncomingMessage,
  response: ServerResponse,
): Promise<string | null> => {
  const sessionId = readCookie(request, "spotify2tidal_sid");

  if (!sessionId) {
    return null;
  }

  const session = spotifySessions.get(sessionId);

  if (!session) {
    return null;
  }

  if (Date.now() < session.expiresAt) {
    return session.accessToken;
  }

  const refreshedSession = await refreshSpotifyToken(session);
  spotifySessions.set(sessionId, refreshedSession);
  writeCookie(response, "spotify2tidal_sid", sessionId);
  return refreshedSession.accessToken;
};

const getAuthorizedTidalSession = async (
  request: IncomingMessage,
  response: ServerResponse,
): Promise<TidalSessionData | null> => {
  const sessionId = readCookie(request, "spotify2tidal_tidal_sid");

  if (!sessionId) {
    return null;
  }

  const session = tidalSessions.get(sessionId);

  if (!session) {
    return null;
  }

  if (Date.now() < session.expiresAt) {
    return session;
  }

  const refreshedSession = await refreshTidalToken(session);
  tidalSessions.set(sessionId, refreshedSession);
  writeCookie(response, "spotify2tidal_tidal_sid", sessionId);
  return refreshedSession;
};

const buildSpotifyAuthorizationUrl = (): string => {
  if (!env.SPOTIFY_CLIENT_ID || !env.SPOTIFY_REDIRECT_URI) {
    throw new Error("Spotify OAuth credentials are missing in .env");
  }

  const authorizationUrl = new URL("https://accounts.spotify.com/authorize");
  authorizationUrl.searchParams.set("client_id", env.SPOTIFY_CLIENT_ID);
  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("redirect_uri", env.SPOTIFY_REDIRECT_URI);
  authorizationUrl.searchParams.set("scope", SPOTIFY_SCOPES.join(" "));
  return authorizationUrl.toString();
};

const buildTidalAuthorizationUrl = (): string => {
  if (!env.TIDAL_CLIENT_ID || !env.TIDAL_REDIRECT_URI) {
    throw new Error("TIDAL OAuth credentials are missing in .env");
  }

  const codeVerifier = createPkceVerifier();
  const codeChallenge = createPkceChallenge(codeVerifier);
  const state = randomUUID();
  tidalPendingAuth.set(state, { codeVerifier });

  const authorizationUrl = new URL("https://login.tidal.com/authorize");
  authorizationUrl.searchParams.set("client_id", env.TIDAL_CLIENT_ID);
  authorizationUrl.searchParams.set("code_challenge", codeChallenge);
  authorizationUrl.searchParams.set("code_challenge_method", "S256");
  authorizationUrl.searchParams.set("redirect_uri", env.TIDAL_REDIRECT_URI);
  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("scope", TIDAL_SCOPES.join(" "));
  authorizationUrl.searchParams.set("state", state);

  return authorizationUrl.toString();
};

const handleSpotifyCallback = async (requestUrl: URL, response: ServerResponse): Promise<void> => {
  const code = requestUrl.searchParams.get("code");
  const error = requestUrl.searchParams.get("error");

  if (error) {
    response.writeHead(302, { Location: "/?spotify_error=" + encodeURIComponent(error) });
    response.end();
    return;
  }

  if (!code) {
    sendIndexHtml(response);
    return;
  }

  const session = await exchangeSpotifyCode(code);
  const sessionId = randomUUID();
  spotifySessions.set(sessionId, session);
  writeCookie(response, "spotify2tidal_sid", sessionId);
  response.writeHead(302, { Location: "/" });
  response.end();
};

const handleTidalCallback = async (requestUrl: URL, response: ServerResponse): Promise<void> => {
  const code = requestUrl.searchParams.get("code");
  const error = requestUrl.searchParams.get("error");
  const state = requestUrl.searchParams.get("state");

  if (error) {
    response.writeHead(302, { Location: "/?tidal_error=" + encodeURIComponent(error) });
    response.end();
    return;
  }

  if (!code || !state) {
    response.writeHead(302, { Location: "/" });
    response.end();
    return;
  }

  const pendingState = tidalPendingAuth.get(state);
  tidalPendingAuth.delete(state);

  if (!pendingState) {
    throw new Error("TIDAL authorization state was not found or has expired");
  }

  const session = await exchangeTidalCode(code, pendingState.codeVerifier);
  const sessionId = randomUUID();
  tidalSessions.set(sessionId, session);
  writeCookie(response, "spotify2tidal_tidal_sid", sessionId);
  response.writeHead(302, { Location: "/" });
  response.end();
};

const runTransferJob = async ({
  countryCode,
  jobId,
  spotifyAccessToken,
  tidalAccessToken,
  tidalUserId,
  type,
  itemIds,
}: {
  countryCode?: string;
  jobId: string;
  spotifyAccessToken: string;
  tidalAccessToken: string;
  tidalUserId: string;
  type: "albums" | "artists" | "playlists";
  itemIds: string[];
}): Promise<void> => {
  updateTransferJob(jobId, (job) => ({
    ...job,
    progress: {
      ...job.progress,
      detail: "Starting transfer",
      phase: type,
    },
    status: "running",
    updatedAt: new Date().toISOString(),
  }));

  const shouldStop = (): boolean => isTransferJobStopping(jobId);
  console.log("[transfer job] starting", {
    countryCode,
    itemCount: itemIds.length,
    jobId,
    tidalUserId,
    type,
  });

  const onProgress = async ({
    completedSteps,
    detail,
    logMessage,
    logPayload,
    phase,
    totalSteps,
  }: {
    completedSteps: number;
    detail: string;
    logMessage?: string;
    logPayload?: unknown;
    phase: string;
    totalSteps: number;
  }): Promise<void> => {
    updateTransferJob(jobId, (job) => {
      const nextLogs = logMessage
        ? [
            ...job.logs,
            {
              detail,
              message: logMessage,
              payload: logPayload,
              timestamp: new Date().toISOString(),
            },
          ].slice(-200)
        : job.logs;

      return {
        ...job,
        logs: nextLogs,
        progress: {
          completedSteps,
          detail,
          percent: toTransferPercent(completedSteps, totalSteps),
          phase,
          totalSteps,
        },
        status: job.status === "cancelling" ? "cancelling" : "running",
        updatedAt: new Date().toISOString(),
      };
    });
  };

  try {
    if (type === "playlists") {
      const spotifyPlaylists = await getAllUserPlaylists(spotifyAccessToken);
      const selectedPlaylists = spotifyPlaylists.filter((playlist) => itemIds.includes(playlist.id));
      const result = await transferSelectedPlaylists({
        countryCode,
        onProgress,
        spotifyAccessToken,
        spotifyPlaylists: selectedPlaylists,
        shouldStop,
        tidalAccessToken,
      });
      markSpotifyTransferItemsTransferred(
        "playlists",
        result.map((playlistResult) => playlistResult.spotifyPlaylist.id),
      );

      if (shouldStop()) {
        updateTransferJob(jobId, (job) => ({
          ...job,
          progress: {
            ...job.progress,
            detail: "Transfer stopped",
          },
          status: "cancelled",
          updatedAt: new Date().toISOString(),
        }));
        return;
      }

      updateTransferJob(jobId, (job) => ({
        ...job,
        progress: {
          ...job.progress,
          detail: "Playlist transfer completed",
          percent: 100,
        },
        result,
        status: "completed",
        updatedAt: new Date().toISOString(),
      }));
      return;
    }

    if (type === "albums") {
      const spotifyAlbums = await getAllUserSavedAlbums(spotifyAccessToken);
      const selectedAlbums = spotifyAlbums.filter((savedAlbum) => itemIds.includes(savedAlbum.album.id));
      const result = await transferSelectedAlbums({
        countryCode,
        onProgress,
        spotifyAlbums: selectedAlbums,
        shouldStop,
        tidalAccessToken,
        tidalUserId,
      });
      const skippedAlbumIds = new Set(result.skipped.map((album) => album.spotifyAlbumId));
      markSpotifyTransferItemsTransferred(
        "albums",
        result.requested
          .filter((album) => !skippedAlbumIds.has(album.spotifyAlbumId))
          .map((album) => album.spotifyAlbumId),
      );

      if (shouldStop()) {
        updateTransferJob(jobId, (job) => ({
          ...job,
          progress: {
            ...job.progress,
            detail: "Transfer stopped",
          },
          status: "cancelled",
          updatedAt: new Date().toISOString(),
        }));
        return;
      }

      updateTransferJob(jobId, (job) => ({
        ...job,
        progress: {
          ...job.progress,
          detail: "Album transfer completed",
          percent: 100,
        },
        result,
        status: "completed",
        updatedAt: new Date().toISOString(),
      }));
      return;
    }

    console.log("[transfer job] selected artist ids requested", {
      itemIds,
      jobId,
    });
    const spotifyArtists = await getAllFollowedArtists(spotifyAccessToken);
    const selectedArtists = spotifyArtists.filter((artist) => itemIds.includes(artist.id));
    console.log("[transfer job] selected artists resolved from Spotify", {
      requestedItemCount: itemIds.length,
      resolvedArtists: selectedArtists.map((artist) => ({
        id: artist.id,
        name: artist.name,
        uri: artist.uri,
      })),
      resolvedCount: selectedArtists.length,
    });
    const result = await transferSelectedArtists({
      countryCode,
      onProgress,
      spotifyArtists: selectedArtists,
      shouldStop,
      tidalAccessToken,
      tidalUserId,
    });
    const skippedArtistIds = new Set(result.skipped.map((artist) => artist.spotifyArtistId));
    markSpotifyTransferItemsTransferred(
      "artists",
      result.requested
        .filter((artist) => !skippedArtistIds.has(artist.spotifyArtistId))
        .map((artist) => artist.spotifyArtistId),
    );

    if (shouldStop()) {
      updateTransferJob(jobId, (job) => ({
        ...job,
        progress: {
          ...job.progress,
          detail: "Transfer stopped",
        },
        status: "cancelled",
        updatedAt: new Date().toISOString(),
      }));
      return;
    }

    updateTransferJob(jobId, (job) => ({
      ...job,
      progress: {
        ...job.progress,
        detail: "Artist transfer completed",
        percent: 100,
      },
      result,
      status: "completed",
      updatedAt: new Date().toISOString(),
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to transfer selection";
    console.error("[transfer job] failed", {
      error,
      jobId,
      message,
      type,
    });

    if (message === "Transfer stopped by user") {
      updateTransferJob(jobId, (job) => ({
        ...job,
        progress: {
          ...job.progress,
          detail: "Transfer stopped",
        },
        status: "cancelled",
        updatedAt: new Date().toISOString(),
      }));
      return;
    }

    updateTransferJob(jobId, (job) => ({
      ...job,
      error: message,
      progress: {
        ...job.progress,
        detail: message,
      },
      status: "failed",
      updatedAt: new Date().toISOString(),
    }));
  }
};

const getCachedUntransferredSpotifyItems = async ({
  type,
}: {
  type: TransferType;
}): Promise<SpotifyPlaylist[] | SpotifySavedAlbum[] | SpotifyArtist[]> => {
  if (type === "playlists") {
    return getUntransferredSpotifyItems<SpotifyPlaylist>("playlists");
  }

  if (type === "albums") {
    return getUntransferredSpotifyItems<SpotifySavedAlbum>("albums");
  }

  return getUntransferredSpotifyItems<SpotifyArtist>("artists");
};

const handleMissingTransferItemsRequest = async (
  request: IncomingMessage,
  response: ServerResponse,
  requestUrl: URL,
): Promise<void> => {
  const spotifyAccessToken = await getAuthorizedSpotifyAccessToken(request, response);
  const type = requestUrl.searchParams.get("type");

  if (!spotifyAccessToken) {
    sendJson(response, 401, { error: "spotify_not_authenticated" });
    return;
  }

  if (type !== "playlists" && type !== "albums" && type !== "artists") {
    sendJson(response, 400, { error: "unsupported_transfer_type" });
    return;
  }

  const items = await getCachedUntransferredSpotifyItems({
    type,
  });

  sendJson(response, 200, items);
};

const handleTransferRequest = async (
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> => {
  const spotifyAccessToken = await getAuthorizedSpotifyAccessToken(request, response);
  const tidalSession = await getAuthorizedTidalSession(request, response);

  if (!spotifyAccessToken) {
    sendJson(response, 401, { error: "spotify_not_authenticated" });
    return;
  }

  if (!tidalSession) {
    sendJson(response, 401, { error: "tidal_not_authenticated" });
    return;
  }

  const body = await readJsonBody<TransferRequestBody>(request);
  const itemIds = body.itemIds ?? [];

  if (!body.type || itemIds.length === 0) {
    sendJson(response, 400, { error: "invalid_transfer_request" });
    return;
  }

  if (body.type !== "playlists" && body.type !== "albums" && body.type !== "artists") {
    sendJson(response, 400, { error: "unsupported_transfer_type" });
    return;
  }

  const transferJob = createTransferJob(body.type);
  transferJobs.set(transferJob.id, transferJob);

  void runTransferJob({
    countryCode: tidalSession.countryCode,
    itemIds,
    jobId: transferJob.id,
    spotifyAccessToken,
    tidalAccessToken: tidalSession.accessToken,
    tidalUserId: tidalSession.userId,
    type: body.type,
  });

  sendJson(response, 202, { jobId: transferJob.id, type: body.type });
};

const handleApiRequest = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
  const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");

  if (requestUrl.pathname === "/api/status") {
    const spotifyAccessToken = await getAuthorizedSpotifyAccessToken(request, response);
    const tidalSession = await getAuthorizedTidalSession(request, response);
    sendJson(response, 200, {
      spotifyAuthenticated: spotifyAccessToken !== null,
      tidalAuthenticated: tidalSession !== null,
    });
    return;
  }

  if (requestUrl.pathname === "/api/spotify/login") {
    response.writeHead(302, { Location: buildSpotifyAuthorizationUrl() });
    response.end();
    return;
  }

  if (requestUrl.pathname === "/api/tidal/login") {
    response.writeHead(302, { Location: buildTidalAuthorizationUrl() });
    response.end();
    return;
  }

  if (requestUrl.pathname === "/api/spotify/logout") {
    const sessionId = readCookie(request, "spotify2tidal_sid");

    if (sessionId) {
      spotifySessions.delete(sessionId);
    }

    clearCookie(response, "spotify2tidal_sid");
    sendJson(response, 200, { ok: true });
    return;
  }

  if (requestUrl.pathname === "/api/tidal/logout") {
    const sessionId = readCookie(request, "spotify2tidal_tidal_sid");

    if (sessionId) {
      tidalSessions.delete(sessionId);
    }

    clearCookie(response, "spotify2tidal_tidal_sid");
    sendJson(response, 200, { ok: true });
    return;
  }

  if (requestUrl.pathname === "/api/spotify/status") {
    const accessToken = await getAuthorizedSpotifyAccessToken(request, response);
    sendJson(response, 200, { authenticated: accessToken !== null });
    return;
  }

  if (requestUrl.pathname === "/api/tidal/status") {
    const session = await getAuthorizedTidalSession(request, response);
    sendJson(response, 200, { authenticated: session !== null });
    return;
  }

  if (requestUrl.pathname === "/api/cache/status") {
    sendJson(response, 200, getTransferCacheStatus());
    return;
  }

  if (requestUrl.pathname === "/api/cache/load") {
    sendJson(response, 200, getCachedSpotifyCollections());
    return;
  }

  if (requestUrl.pathname === "/api/cache/refresh" && request.method === "POST") {
    const accessToken = await getAuthorizedSpotifyAccessToken(request, response);

    if (!accessToken) {
      sendJson(response, 401, { error: "spotify_not_authenticated" });
      return;
    }

    const collections = await loadAllSpotifyCollections(accessToken);
    sendJson(response, 200, collections);
    return;
  }

  if (requestUrl.pathname === "/api/spotify/playlists") {
    const accessToken = await getAuthorizedSpotifyAccessToken(request, response);

    if (!accessToken) {
      sendJson(response, 401, { error: "spotify_not_authenticated" });
      return;
    }

    const playlists = await getAllUserPlaylists(accessToken);
    upsertSpotifyTransferCache("playlists", playlists);
    sendJson(response, 200, playlists);
    return;
  }

  if (requestUrl.pathname === "/api/spotify/albums") {
    const accessToken = await getAuthorizedSpotifyAccessToken(request, response);

    if (!accessToken) {
      sendJson(response, 401, { error: "spotify_not_authenticated" });
      return;
    }

    const albums = await getAllUserSavedAlbums(accessToken);
    upsertSpotifyTransferCache("albums", albums);
    sendJson(response, 200, albums);
    return;
  }

  if (requestUrl.pathname === "/api/spotify/artists") {
    const accessToken = await getAuthorizedSpotifyAccessToken(request, response);

    if (!accessToken) {
      sendJson(response, 401, { error: "spotify_not_authenticated" });
      return;
    }

    const artists = await getAllFollowedArtists(accessToken);
    upsertSpotifyTransferCache("artists", artists);
    sendJson(response, 200, artists);
    return;
  }

  if (requestUrl.pathname.startsWith("/api/spotify/playlists/") && requestUrl.pathname.endsWith("/tracks")) {
    const accessToken = await getAuthorizedSpotifyAccessToken(request, response);

    if (!accessToken) {
      sendJson(response, 401, { error: "spotify_not_authenticated" });
      return;
    }

    const playlistId = requestUrl.pathname.split("/")[4];
    const tracks = await getAllPlaylistTracks(accessToken, playlistId);
    sendJson(response, 200, tracks);
    return;
  }

  if (requestUrl.pathname.startsWith("/api/spotify/albums/") && requestUrl.pathname.endsWith("/tracks")) {
    const accessToken = await getAuthorizedSpotifyAccessToken(request, response);

    if (!accessToken) {
      sendJson(response, 401, { error: "spotify_not_authenticated" });
      return;
    }

    const albumId = requestUrl.pathname.split("/")[4];
    const tracks = await getAllAlbumTracks(accessToken, albumId);
    sendJson(response, 200, tracks);
    return;
  }

  if (requestUrl.pathname === "/api/transfer/missing" && request.method === "GET") {
    await handleMissingTransferItemsRequest(request, response, requestUrl);
    return;
  }

  if (requestUrl.pathname.startsWith("/api/transfer/") && request.method === "GET") {
    const jobId = requestUrl.pathname.split("/")[3];
    const transferJob = jobId ? transferJobs.get(jobId) : undefined;

    if (!transferJob) {
      sendJson(response, 404, { error: "transfer_job_not_found" });
      return;
    }

    sendJson(response, 200, transferJob);
    return;
  }

  if (requestUrl.pathname.startsWith("/api/transfer/") && requestUrl.pathname.endsWith("/cancel") && request.method === "POST") {
    const jobId = requestUrl.pathname.split("/")[3];
    const transferJob = jobId ? transferJobs.get(jobId) : undefined;

    if (!transferJob) {
      sendJson(response, 404, { error: "transfer_job_not_found" });
      return;
    }

    if (transferJob.status === "completed" || transferJob.status === "failed" || transferJob.status === "cancelled") {
      sendJson(response, 200, { ok: true, status: transferJob.status });
      return;
    }

    updateTransferJob(jobId, (job) => ({
      ...job,
      progress: {
        ...job.progress,
        detail: "Stopping transfer...",
      },
      status: "cancelling",
      updatedAt: new Date().toISOString(),
    }));

    sendJson(response, 202, { ok: true, status: "cancelling" });
    return;
  }

  if (requestUrl.pathname === "/api/transfer" && request.method === "POST") {
    await handleTransferRequest(request, response);
    return;
  }

  sendText(response, 404, "Not found");
};

const startServer = (): void => {
  const spotifyRedirectUrl = getSpotifyRedirectUrl();
  const tidalRedirectUrl = getTidalRedirectUrl();
  const port = Number(spotifyRedirectUrl.port || tidalRedirectUrl.port || 80);
  const spotifyCallbackPath = spotifyRedirectUrl.pathname || "/";
  const tidalCallbackPath = tidalRedirectUrl.pathname || "/";

  const server = createServer(async (request, response) => {
    try {
      const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);
      const pathname = requestUrl.pathname;

      if (pathname.startsWith("/api/")) {
        await handleApiRequest(request, response);
        return;
      }

      if (pathname === spotifyCallbackPath) {
        await handleSpotifyCallback(requestUrl, response);
        return;
      }

      if (pathname === tidalCallbackPath) {
        await handleTidalCallback(requestUrl, response);
        return;
      }

      if (pathname === "/") {
        sendIndexHtml(response);
        return;
      }

      servePublicAsset(response, pathname);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown server error";
      sendJson(response, 500, { error: message });
    }
  });

  server.listen(port);
};

startServer();
