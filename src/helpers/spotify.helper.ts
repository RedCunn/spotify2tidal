import {
  SpotifyAlbumTrack,
  SpotifyAlbumTracksRequestOptions,
  SpotifyArtist,
  SpotifyCursorPagingResponse,
  SpotifyFollowedArtistsRequestOptions,
  SpotifyApiError,
  SpotifyPagingResponse,
  SpotifyPlaylist,
  SpotifyPlaylistTrack,
  SpotifyPlaylistTracksRequestOptions,
  SpotifyRequestOptions,
  SpotifySavedAlbum,
} from "../types/spotify.types";

const SPOTIFY_API_BASE_URL = "https://api.spotify.com/v1";
const DEFAULT_PAGE_LIMIT = 50;

const createSpotifyUrl = (path: string, query: Record<string, string | number | undefined>) => {
  const url = new URL(`${SPOTIFY_API_BASE_URL}${path}`);

  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) {
      url.searchParams.set(key, String(value));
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

const spotifyGet = async <TResponse>(url: string, accessToken: string): Promise<TResponse> => {
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
  });

  if (!response.ok) {
    const details = await parseResponseBody(response);

    throw new SpotifyApiError(
      `Spotify API request failed with status ${response.status}`,
      response.status,
      details,
    );
  }

  return (await parseResponseBody(response)) as TResponse;
};

const getSpotifyPage = async <TItem>(
  path: string,
  { accessToken, limit = DEFAULT_PAGE_LIMIT, offset = 0 }: SpotifyRequestOptions,
): Promise<SpotifyPagingResponse<TItem>> => {
  const url = createSpotifyUrl(path, { limit, offset });
  return spotifyGet<SpotifyPagingResponse<TItem>>(url, accessToken);
};

export const getUserPlaylists = async (
  options: SpotifyRequestOptions,
): Promise<SpotifyPagingResponse<SpotifyPlaylist>> => {
  return getSpotifyPage<SpotifyPlaylist>("/me/playlists", options);
};

export const getUserSavedAlbums = async (
  options: SpotifyRequestOptions,
): Promise<SpotifyPagingResponse<SpotifySavedAlbum>> => {
  return getSpotifyPage<SpotifySavedAlbum>("/me/albums", options);
};

export const getPlaylistTracks = async ({
  playlistId,
  ...options
}: SpotifyPlaylistTracksRequestOptions): Promise<SpotifyPagingResponse<SpotifyPlaylistTrack>> => {
  return getSpotifyPage<SpotifyPlaylistTrack>(`/playlists/${playlistId}/tracks`, options);
};

export const getAlbumTracks = async ({
  albumId,
  ...options
}: SpotifyAlbumTracksRequestOptions): Promise<SpotifyPagingResponse<SpotifyAlbumTrack>> => {
  return getSpotifyPage<SpotifyAlbumTrack>(`/albums/${albumId}/tracks`, options);
};

export const getFollowedArtists = async ({
  accessToken,
  after,
  limit = DEFAULT_PAGE_LIMIT,
}: SpotifyFollowedArtistsRequestOptions): Promise<SpotifyCursorPagingResponse<SpotifyArtist>> => {
  const url = createSpotifyUrl("/me/following", {
    after,
    limit,
    type: "artist",
  });
  return spotifyGet<SpotifyCursorPagingResponse<SpotifyArtist>>(url, accessToken);
};

export const getAllUserPlaylists = async (
  accessToken: string,
  limit = DEFAULT_PAGE_LIMIT,
): Promise<SpotifyPlaylist[]> => {
  const playlists: SpotifyPlaylist[] = [];
  let offset = 0;
  let hasNextPage = true;

  while (hasNextPage) {
    const page = await getUserPlaylists({ accessToken, limit, offset });
    playlists.push(...page.items);
    offset += page.items.length;
    hasNextPage = page.next !== null;
  }

  return playlists;
};

export async function* iterateUserPlaylists(
  accessToken: string,
  limit = DEFAULT_PAGE_LIMIT,
): AsyncGenerator<SpotifyPlaylist[], void, void> {
  let offset = 0;
  let hasNextPage = true;

  while (hasNextPage) {
    const page = await getUserPlaylists({ accessToken, limit, offset });
    yield page.items;
    offset += page.items.length;
    hasNextPage = page.next !== null;
  }
}

export const getAllUserSavedAlbums = async (
  accessToken: string,
  limit = DEFAULT_PAGE_LIMIT,
): Promise<SpotifySavedAlbum[]> => {
  const albums: SpotifySavedAlbum[] = [];
  let offset = 0;
  let hasNextPage = true;

  while (hasNextPage) {
    const page = await getUserSavedAlbums({ accessToken, limit, offset });
    albums.push(...page.items);
    offset += page.items.length;
    hasNextPage = page.next !== null;
  }

  return albums;
};

export async function* iterateUserSavedAlbums(
  accessToken: string,
  limit = DEFAULT_PAGE_LIMIT,
): AsyncGenerator<SpotifySavedAlbum[], void, void> {
  let offset = 0;
  let hasNextPage = true;

  while (hasNextPage) {
    const page = await getUserSavedAlbums({ accessToken, limit, offset });
    yield page.items;
    offset += page.items.length;
    hasNextPage = page.next !== null;
  }
}

export const getAllPlaylistTracks = async (
  accessToken: string,
  playlistId: string,
  limit = DEFAULT_PAGE_LIMIT,
): Promise<SpotifyPlaylistTrack[]> => {
  const tracks: SpotifyPlaylistTrack[] = [];
  let offset = 0;
  let hasNextPage = true;

  while (hasNextPage) {
    const page = await getPlaylistTracks({ accessToken, limit, offset, playlistId });
    tracks.push(...page.items);
    offset += page.items.length;
    hasNextPage = page.next !== null;
  }

  return tracks;
};

export async function* iteratePlaylistTracks(
  accessToken: string,
  playlistId: string,
  limit = DEFAULT_PAGE_LIMIT,
): AsyncGenerator<SpotifyPlaylistTrack[], void, void> {
  let offset = 0;
  let hasNextPage = true;

  while (hasNextPage) {
    const page = await getPlaylistTracks({ accessToken, limit, offset, playlistId });
    yield page.items;
    offset += page.items.length;
    hasNextPage = page.next !== null;
  }
}

export const getAllAlbumTracks = async (
  accessToken: string,
  albumId: string,
  limit = DEFAULT_PAGE_LIMIT,
): Promise<SpotifyAlbumTrack[]> => {
  const tracks: SpotifyAlbumTrack[] = [];
  let offset = 0;
  let hasNextPage = true;

  while (hasNextPage) {
    const page = await getAlbumTracks({ accessToken, albumId, limit, offset });
    tracks.push(...page.items);
    offset += page.items.length;
    hasNextPage = page.next !== null;
  }

  return tracks;
};

export const getAllFollowedArtists = async (
  accessToken: string,
  limit = DEFAULT_PAGE_LIMIT,
): Promise<SpotifyArtist[]> => {
  const artists: SpotifyArtist[] = [];
  let after: string | undefined;
  let hasNextPage = true;

  while (hasNextPage) {
    const page = await getFollowedArtists({ accessToken, after, limit });
    artists.push(...page.artists.items);
    after = page.artists.cursors.after ?? undefined;
    hasNextPage = page.artists.next !== null && after !== undefined;
  }

  return artists;
};

export async function* iterateFollowedArtists(
  accessToken: string,
  limit = DEFAULT_PAGE_LIMIT,
): AsyncGenerator<SpotifyArtist[], void, void> {
  let after: string | undefined;
  let hasNextPage = true;

  while (hasNextPage) {
    const page = await getFollowedArtists({ accessToken, after, limit });
    yield page.artists.items;
    after = page.artists.cursors.after ?? undefined;
    hasNextPage = page.artists.next !== null && after !== undefined;
  }
}
