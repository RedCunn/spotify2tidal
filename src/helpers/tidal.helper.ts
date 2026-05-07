import {
  TidalAddPlaylistTracksOptions,
  TidalAlbum,
  TidalApiError,
  TidalAlbumSearchOptions,
  TidalArtist,
  TidalArtistSearchOptions,
  TidalCollectionRelationshipOptions,
  TidalCreatePlaylistOptions,
  TidalJsonApiListResponse,
  TidalJsonApiResponse,
  TidalPlaylist,
  TidalSaveArtistsOptions,
  TidalSaveAlbumsOptions,
  TidalTrack,
  TidalTrackSearchOptions,
} from "../types/tidal.types";

const TIDAL_API_BASE_URL = "https://openapi.tidal.com/v2";
const TIDAL_CONTENT_TYPE = "application/vnd.api+json";
const TIDAL_MAX_RETRIES = 5;
const TIDAL_RETRY_BASE_DELAY_MS = 1000;

const createTidalUrl = (path: string, query: Record<string, string | undefined>) => {
  const url = new URL(`${TIDAL_API_BASE_URL}${path}`);

  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) {
      url.searchParams.set(key, value);
    }
  }

  return url.toString();
};

const createNextTidalUrl = (nextUrl: string): string => {
  const url = nextUrl.startsWith("http://") || nextUrl.startsWith("https://")
    ? new URL(nextUrl)
    : nextUrl.startsWith("/")
      ? new URL(`${TIDAL_API_BASE_URL}${nextUrl}`)
      : new URL(nextUrl, `${TIDAL_API_BASE_URL}/`);

  if (url.origin === new URL(TIDAL_API_BASE_URL).origin && !url.pathname.startsWith("/v2/")) {
    url.pathname = `/v2${url.pathname}`;
  }

  return url.toString();
};

const parseResponseBody = async (response: Response): Promise<unknown> => {
  const rawBody = await response.text();

  if (!rawBody) {
    return null;
  }

  try {
    return JSON.parse(rawBody) as unknown;
  } catch {
    return rawBody;
  }
};

const sleep = async (delayMs: number): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, delayMs));
};

const getRetryDelayMs = (response: Response, attempt: number): number => {
  const retryAfterHeader = response.headers.get("retry-after");

  if (retryAfterHeader) {
    const retryAfterSeconds = Number(retryAfterHeader);

    if (!Number.isNaN(retryAfterSeconds) && retryAfterSeconds >= 0) {
      return retryAfterSeconds * 1000;
    }
  }

  return TIDAL_RETRY_BASE_DELAY_MS * 2 ** attempt;
};

const summarizeRequestBody = (body: RequestInit["body"]): unknown => {
  if (typeof body !== "string") {
    return body ?? null;
  }

  try {
    return JSON.parse(body) as unknown;
  } catch {
    return body;
  }
};

const tidalRequest = async <TResponse>(
  url: string,
  accessToken: string,
  options: RequestInit,
): Promise<TResponse> => {
  for (let attempt = 0; attempt <= TIDAL_MAX_RETRIES; attempt += 1) {
    console.log("[TIDAL API] request", {
      attempt: attempt + 1,
      body: summarizeRequestBody(options.body),
      method: options.method ?? "GET",
      url,
    });

    const response = await fetch(url, {
      ...options,
      headers: {
        Accept: TIDAL_CONTENT_TYPE,
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": TIDAL_CONTENT_TYPE,
        ...(options.headers ?? {}),
      },
    });

    console.log("[TIDAL API] response", {
      attempt: attempt + 1,
      method: options.method ?? "GET",
      status: response.status,
      statusText: response.statusText,
      url,
    });

    if (response.ok) {
      if (response.status === 204) {
        return undefined as TResponse;
      }

      return (await parseResponseBody(response)) as TResponse;
    }

    if (response.status === 429 && attempt < TIDAL_MAX_RETRIES) {
      const retryDelayMs = getRetryDelayMs(response, attempt);
      console.log("[TIDAL API] rate limited, retrying", {
        attempt: attempt + 1,
        retryDelayMs,
        url,
      });
      await sleep(retryDelayMs);
      continue;
    }

    const details = await parseResponseBody(response);
    console.error("[TIDAL API] error", {
      body: summarizeRequestBody(options.body),
      details,
      method: options.method ?? "GET",
      status: response.status,
      statusText: response.statusText,
      url,
    });

    throw new TidalApiError(
      `TIDAL API request failed with status ${response.status}`,
      response.status,
      details,
    );
  }

  throw new TidalApiError("TIDAL API request exceeded retry limit", 429, null);
};

export const createTidalPlaylist = async ({
  accessToken,
  name,
  description,
  public: isPublic = true,
}: TidalCreatePlaylistOptions): Promise<TidalJsonApiResponse<TidalPlaylist>> => {
  const attributes: TidalPlaylist["attributes"] = {
    accessType: isPublic ? "PUBLIC" : "UNLISTED",
    name,
  };

  if (description !== undefined) {
    attributes.description = description;
  }

  return tidalRequest<TidalJsonApiResponse<TidalPlaylist>>(
    createTidalUrl("/playlists", {}),
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        data: {
          attributes,
          type: "playlists",
        },
      }),
    },
  );
};

export const searchTidalAlbums = async ({
  accessToken,
  countryCode,
  query,
  include = "albums",
}: TidalAlbumSearchOptions): Promise<TidalJsonApiListResponse<TidalAlbum>> => {
  return tidalRequest<TidalJsonApiListResponse<TidalAlbum>>(
    createTidalUrl(`/searchResults/${encodeURIComponent(query)}/relationships/albums`, {
      countryCode,
      include,
    }),
    accessToken,
    {
      method: "GET",
    },
  );
};

export const searchTidalTracks = async ({
  accessToken,
  countryCode,
  query,
  include = "tracks",
}: TidalTrackSearchOptions): Promise<TidalJsonApiListResponse<TidalTrack>> => {
  return tidalRequest<TidalJsonApiListResponse<TidalTrack>>(
    createTidalUrl(`/searchResults/${encodeURIComponent(query)}/relationships/tracks`, {
      countryCode,
      include,
    }),
    accessToken,
    {
      method: "GET",
    },
  );
};

export const searchTidalArtists = async ({
  accessToken,
  countryCode,
  query,
  include = "artists",
}: TidalArtistSearchOptions): Promise<TidalJsonApiListResponse<TidalArtist>> => {
  console.log("[TIDAL artists] searching", {
    countryCode,
    include,
    query,
  });

  return tidalRequest<TidalJsonApiListResponse<TidalArtist>>(
    createTidalUrl(`/searchResults/${encodeURIComponent(query)}/relationships/artists`, {
      countryCode,
      include,
    }),
    accessToken,
    {
      method: "GET",
    },
  );
};

export const addTidalPlaylistTracks = async ({
  accessToken,
  playlistId,
  trackIds,
  countryCode,
}: TidalAddPlaylistTracksOptions): Promise<void> => {
  await tidalRequest<void>(
    createTidalUrl(`/playlists/${playlistId}/relationships/items`, {
      countryCode,
    }),
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        data: trackIds.map((trackId) => ({
          id: trackId,
          type: "tracks",
        })),
      }),
    },
  );
};

export const getTidalCollectionRelationship = async <TResource>({
  accessToken,
  countryCode,
  cursor,
  include,
  relationship,
  userId,
}: TidalCollectionRelationshipOptions): Promise<TidalJsonApiListResponse<TResource>> => {
  return tidalRequest<TidalJsonApiListResponse<TResource>>(
    createTidalUrl(`/userCollections/${userId}/relationships/${relationship}`, {
      countryCode,
      cursor,
      include,
    }),
    accessToken,
    {
      method: "GET",
    },
  );
};

export const getAllTidalCollectionRelationship = async <TResource>({
  accessToken,
  countryCode,
  include,
  relationship,
  userId,
}: Omit<TidalCollectionRelationshipOptions, "cursor">): Promise<TidalJsonApiListResponse<TResource>> => {
  const data: TResource[] = [];
  const included: unknown[] = [];
  let nextUrl: string | undefined = createTidalUrl(`/userCollections/${userId}/relationships/${relationship}`, {
    countryCode,
    include,
  });

  while (nextUrl !== undefined) {
    const page: TidalJsonApiListResponse<TResource> = await tidalRequest<TidalJsonApiListResponse<TResource>>(nextUrl, accessToken, {
      method: "GET",
    });

    data.push(...page.data);

    if (page.included) {
      included.push(...page.included);
    }

    nextUrl = page.links?.next ? createNextTidalUrl(page.links.next) : undefined;
  }

  return {
    data,
    included,
  };
};

export const saveTidalAlbums = async ({
  accessToken,
  userId,
  albumIds,
  countryCode,
}: TidalSaveAlbumsOptions): Promise<TidalJsonApiListResponse<TidalAlbum> | void> => {
  return tidalRequest<TidalJsonApiListResponse<TidalAlbum> | void>(
    createTidalUrl(`/userCollections/${userId}/relationships/albums`, {
      countryCode,
    }),
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        data: albumIds.map((albumId) => ({
          id: albumId,
          type: "albums",
        })),
      }),
    },
  );
};

export const saveTidalArtists = async ({
  accessToken,
  userId,
  artistIds,
  countryCode,
}: TidalSaveArtistsOptions): Promise<TidalJsonApiListResponse<TidalArtist> | void> => {
  console.log("[TIDAL artists] saving batch", {
    artistIds,
    batchSize: artistIds.length,
    countryCode,
    userId,
  });

  return tidalRequest<TidalJsonApiListResponse<TidalArtist> | void>(
    createTidalUrl(`/userCollections/${userId}/relationships/artists`, {
      countryCode,
    }),
    accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        data: artistIds.map((artistId) => ({
          id: artistId,
          type: "artists",
        })),
      }),
    },
  );
};
