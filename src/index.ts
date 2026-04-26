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
  transferSelectedAlbums,
  transferSelectedArtists,
  transferSelectedPlaylists,
} from "./migration.manager";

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

interface TidalProfileResponse {
  countryCode?: string;
  userId: number | string;
}

interface TidalJwtPayload {
  countryCode?: string;
  sub?: string;
  userId?: string | number;
}

const PUBLIC_DIR = resolve(process.cwd(), "public");
const ENV_PATH = resolve(process.cwd(), ".env");
const SPOTIFY_SCOPES = ["playlist-read-private", "user-library-read", "user-follow-read"];
const TIDAL_SCOPES = ["collection.write", "playlists.write", "search.read", "user.read"];
const spotifySessions = new Map<string, OAuthSessionData>();
const tidalSessions = new Map<string, TidalSessionData>();
const tidalPendingAuth = new Map<string, PendingPkceState>();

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
  const profileEndpoints = [
    "https://login.tidal.com/oauth2/me",
    "https://auth.tidal.com/v1/oauth2/me",
  ];

  let lastErrorMessage = "TIDAL profile request failed";
  const jwtPayload = decodeJwtPayload(accessToken);
  const derivedUserId = jwtPayload?.userId ?? jwtPayload?.sub;

  for (const endpoint of profileEndpoints) {
    const response = await fetch(endpoint, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (response.ok) {
      return (await response.json()) as TidalProfileResponse;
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

    if (response.status === 403 && derivedUserId) {
      return {
        countryCode: jwtPayload?.countryCode,
        userId: derivedUserId,
      };
    }
  }

  if (derivedUserId) {
    return {
      countryCode: jwtPayload?.countryCode ?? env.TIDAL_COUNTRY_CODE,
      userId: derivedUserId,
    };
  }

  if (env.TIDAL_USER_ID) {
    return {
      countryCode: env.TIDAL_COUNTRY_CODE,
      userId: env.TIDAL_USER_ID,
    };
  }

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

  return {
    accessToken: tokenResponse.access_token,
    countryCode: profile.countryCode,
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

  if (body.type === "playlists") {
    const spotifyPlaylists = await getAllUserPlaylists(spotifyAccessToken);
    const selectedPlaylists = spotifyPlaylists.filter((playlist) => itemIds.includes(playlist.id));
    const result = await transferSelectedPlaylists({
      countryCode: tidalSession.countryCode,
      spotifyAccessToken,
      spotifyPlaylists: selectedPlaylists,
      tidalAccessToken: tidalSession.accessToken,
    });
    sendJson(response, 200, { result, type: body.type });
    return;
  }

  if (body.type === "albums") {
    const spotifyAlbums = await getAllUserSavedAlbums(spotifyAccessToken);
    const selectedAlbums = spotifyAlbums.filter((savedAlbum) => itemIds.includes(savedAlbum.album.id));
    const result = await transferSelectedAlbums({
      countryCode: tidalSession.countryCode,
      spotifyAlbums: selectedAlbums,
      tidalAccessToken: tidalSession.accessToken,
      tidalUserId: tidalSession.userId,
    });
    sendJson(response, 200, { result, type: body.type });
    return;
  }

  if (body.type === "artists") {
    const spotifyArtists = await getAllFollowedArtists(spotifyAccessToken);
    const selectedArtists = spotifyArtists.filter((artist) => itemIds.includes(artist.id));
    const result = await transferSelectedArtists({
      countryCode: tidalSession.countryCode,
      spotifyArtists: selectedArtists,
      tidalAccessToken: tidalSession.accessToken,
      tidalUserId: tidalSession.userId,
    });
    sendJson(response, 200, { result, type: body.type });
    return;
  }

  sendJson(response, 400, { error: "unsupported_transfer_type" });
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

  if (requestUrl.pathname === "/api/spotify/playlists") {
    const accessToken = await getAuthorizedSpotifyAccessToken(request, response);

    if (!accessToken) {
      sendJson(response, 401, { error: "spotify_not_authenticated" });
      return;
    }

    const playlists = await getAllUserPlaylists(accessToken);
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
