import {
  TidalAddPlaylistTracksOptions,
  TidalAlbum,
  TidalApiError,
  TidalAlbumSearchOptions,
  TidalArtist,
  TidalArtistSearchOptions,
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

const tidalRequest = async <TResponse>(
  url: string,
  accessToken: string,
  options: RequestInit,
): Promise<TResponse> => {
  for (let attempt = 0; attempt <= TIDAL_MAX_RETRIES; attempt += 1) {
    const response = await fetch(url, {
      ...options,
      headers: {
        Accept: TIDAL_CONTENT_TYPE,
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": TIDAL_CONTENT_TYPE,
        ...(options.headers ?? {}),
      },
    });

    if (response.ok) {
      if (response.status === 204) {
        return undefined as TResponse;
      }

      return (await parseResponseBody(response)) as TResponse;
    }

    if (response.status === 429 && attempt < TIDAL_MAX_RETRIES) {
      await sleep(getRetryDelayMs(response, attempt));
      continue;
    }

    const details = await parseResponseBody(response);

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
