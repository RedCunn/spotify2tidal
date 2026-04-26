import {
  getAllFollowedArtists,
  getAllPlaylistTracks,
  getAllUserPlaylists,
  getAllUserSavedAlbums,
} from "./helpers/spotify.helper";
import {
  addTidalPlaylistTracks,
  createTidalPlaylist,
  saveTidalArtists,
  saveTidalAlbums,
  searchTidalAlbums,
  searchTidalArtists,
  searchTidalTracks,
} from "./helpers/tidal.helper";
import {
  ArtistTransferResult,
  AlbumTransferResult,
  PlaylistTransferResult,
  SpotifyAlbumGrouping,
  SpotifyArtistGrouping,
  SpotifyTrackGrouping,
  TidalAlbumCandidate,
  TidalArtistCandidate,
  TidalTrackCandidate,
  TidalPlaylistInput,
  TransferAlbumsOptions,
  TransferPlaylistsOptions,
} from "./types/migration.types";
import { SpotifyArtist, SpotifyPlaylist, SpotifySavedAlbum, SpotifyTrack } from "./types/spotify.types";

const TIDAL_ALBUM_BATCH_SIZE = 20;
const TIDAL_PLAYLIST_TRACK_BATCH_SIZE = 100;
const TIDAL_PLAYLIST_NAME_MAX_LENGTH = 100;
const TIDAL_PLAYLIST_DESCRIPTION_MAX_LENGTH = 500;

const normalizeText = (value: string): string => {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
};

const sanitizePlainText = (value: string, maxLength: number): string => {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
};

const chunkArray = <TItem>(items: TItem[], size: number): TItem[][] => {
  const chunks: TItem[][] = [];

  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }

  return chunks;
};

export const mapSpotifyPlaylistToTidalPlaylistInput = (
  playlist: SpotifyPlaylist,
): TidalPlaylistInput => {
  const sanitizedName = sanitizePlainText(playlist.name, TIDAL_PLAYLIST_NAME_MAX_LENGTH);
  const sanitizedDescription = playlist.description
    ? sanitizePlainText(playlist.description, TIDAL_PLAYLIST_DESCRIPTION_MAX_LENGTH)
    : "";

  return {
    description: sanitizedDescription || undefined,
    name: sanitizedName || "Imported Playlist",
    public: playlist.public ?? false,
  };
};

export const mapSpotifySavedAlbumToTidalCandidate = (
  savedAlbum: SpotifySavedAlbum,
): TidalAlbumCandidate => {
  return {
    artistNames: savedAlbum.album.artists.map((artist) => artist.name),
    name: savedAlbum.album.name,
    releaseDate: savedAlbum.album.release_date,
    spotifyAlbumId: savedAlbum.album.id,
    spotifyUri: savedAlbum.album.uri,
  };
};

export const mapSpotifyTrackToTidalCandidate = (track: SpotifyTrack): TidalTrackCandidate => {
  return {
    albumName: track.album.name,
    artistNames: track.artists.map((artist) => artist.name),
    durationMs: track.duration_ms,
    name: track.name,
    releaseDate: track.album.release_date,
    spotifyTrackId: track.id,
    spotifyUri: track.uri,
  };
};

export const mapSpotifyArtistToTidalCandidate = (artist: SpotifyArtist): TidalArtistCandidate => {
  return {
    genres: artist.genres,
    name: artist.name,
    popularity: artist.popularity,
    spotifyArtistId: artist.id,
    spotifyUri: artist.uri,
  };
};

export const buildTidalAlbumSearchQuery = (album: TidalAlbumCandidate): string => {
  const primaryArtist = album.artistNames[0];
  return primaryArtist ? `${album.name} ${primaryArtist}` : album.name;
};

export const buildTidalTrackSearchQuery = (track: TidalTrackCandidate): string => {
  const primaryArtist = track.artistNames[0];
  return primaryArtist ? `${track.name} ${primaryArtist}` : track.name;
};

export const buildTidalArtistSearchQuery = (artist: TidalArtistCandidate): string => {
  return artist.name;
};

export const resolveTidalAlbumIdFromSpotifyAlbum = async (
  album: TidalAlbumCandidate,
  tidalAccessToken: string,
  countryCode?: string,
): Promise<string | null> => {
  const response = await searchTidalAlbums({
    accessToken: tidalAccessToken,
    countryCode,
    query: buildTidalAlbumSearchQuery(album),
  });

  if (response.data.length === 0) {
    return null;
  }

  const normalizedName = normalizeText(album.name);

  const exactNameMatch = response.data.find((tidalAlbum) => {
    const tidalTitle = tidalAlbum.attributes?.title;
    return tidalTitle !== undefined && normalizeText(tidalTitle) === normalizedName;
  });

  return exactNameMatch?.id ?? response.data[0]?.id ?? null;
};

export const resolveTidalTrackIdFromSpotifyTrack = async (
  track: TidalTrackCandidate,
  tidalAccessToken: string,
  countryCode?: string,
): Promise<string | null> => {
  const response = await searchTidalTracks({
    accessToken: tidalAccessToken,
    countryCode,
    query: buildTidalTrackSearchQuery(track),
  });

  if (response.data.length === 0) {
    return null;
  }

  const normalizedName = normalizeText(track.name);

  const exactNameMatch = response.data.find((tidalTrack) => {
    const tidalTitle = tidalTrack.attributes?.title;
    return tidalTitle !== undefined && normalizeText(tidalTitle) === normalizedName;
  });

  return exactNameMatch?.id ?? response.data[0]?.id ?? null;
};

export const resolveTidalArtistIdFromSpotifyArtist = async (
  artist: TidalArtistCandidate,
  tidalAccessToken: string,
  countryCode?: string,
): Promise<string | null> => {
  const response = await searchTidalArtists({
    accessToken: tidalAccessToken,
    countryCode,
    query: buildTidalArtistSearchQuery(artist),
  });

  if (response.data.length === 0) {
    return null;
  }

  const normalizedName = normalizeText(artist.name);

  const exactNameMatch = response.data.find((tidalArtist) => {
    const tidalName = tidalArtist.attributes?.name;
    return tidalName !== undefined && normalizeText(tidalName) === normalizedName;
  });

  return exactNameMatch?.id ?? response.data[0]?.id ?? null;
};

export const mapFollowedSpotifyArtistsToTidalCandidates = async (
  spotifyAccessToken: string,
  limit?: number,
): Promise<SpotifyArtistGrouping[]> => {
  const followedArtists = await getAllFollowedArtists(spotifyAccessToken, limit);
  return followedArtists.map((artist) => ({
    candidate: mapSpotifyArtistToTidalCandidate(artist),
    source: artist,
  }));
};

export const transferArtists = async ({
  spotifyAccessToken,
  tidalAccessToken,
  tidalUserId,
  countryCode,
  limit,
  resolveTidalArtistId,
}: {
  spotifyAccessToken: string;
  tidalAccessToken: string;
  tidalUserId: string;
  countryCode?: string;
  limit?: number;
  resolveTidalArtistId?: (artist: TidalArtistCandidate) => Promise<string | null>;
}): Promise<ArtistTransferResult> => {
  const groupedArtists = await mapFollowedSpotifyArtistsToTidalCandidates(spotifyAccessToken, limit);
  const transferredArtistIds: string[] = [];
  const skipped: TidalArtistCandidate[] = [];
  const resolvedArtistIds = new Set<string>();
  const artistResolver =
    resolveTidalArtistId ??
    ((artist: TidalArtistCandidate) =>
      resolveTidalArtistIdFromSpotifyArtist(artist, tidalAccessToken, countryCode));

  for (const { candidate } of groupedArtists) {
    const tidalArtistId = await artistResolver(candidate);

    if (tidalArtistId === null) {
      skipped.push(candidate);
      continue;
    }

    resolvedArtistIds.add(tidalArtistId);
  }

  const batches = chunkArray(Array.from(resolvedArtistIds), TIDAL_ALBUM_BATCH_SIZE);

  for (const batch of batches) {
    await saveTidalArtists({
      accessToken: tidalAccessToken,
      artistIds: batch,
      countryCode,
      userId: tidalUserId,
    });

    transferredArtistIds.push(...batch);
  }

  return {
    requested: groupedArtists.map(({ candidate }) => candidate),
    skipped,
    transferredArtistIds,
  };
};

export const transferPlaylists = async ({
  spotifyAccessToken,
  tidalAccessToken,
  countryCode,
  limit,
  resolveTidalTrackId,
}: TransferPlaylistsOptions): Promise<PlaylistTransferResult[]> => {
  const spotifyPlaylists = await getAllUserPlaylists(spotifyAccessToken, limit);
  const transfers: PlaylistTransferResult[] = [];
  const trackResolver =
    resolveTidalTrackId ??
    ((track: TidalTrackCandidate) =>
      resolveTidalTrackIdFromSpotifyTrack(track, tidalAccessToken, countryCode));

  for (const spotifyPlaylist of spotifyPlaylists) {
    try {
      const tidalPlaylistInput = mapSpotifyPlaylistToTidalPlaylistInput(spotifyPlaylist);
      const tidalResponse = await createTidalPlaylist({
        accessToken: tidalAccessToken,
        ...tidalPlaylistInput,
      });
      const spotifyPlaylistTracks = await getAllPlaylistTracks(
        spotifyAccessToken,
        spotifyPlaylist.id,
        limit,
      );
      const groupedTracks: SpotifyTrackGrouping[] = spotifyPlaylistTracks
        .filter((playlistTrack) => playlistTrack.track !== null && !playlistTrack.is_local)
        .map((playlistTrack) => ({
          candidate: mapSpotifyTrackToTidalCandidate(playlistTrack.track as SpotifyTrack),
          source: playlistTrack.track as SpotifyTrack,
        }));
      const skippedTracks: TidalTrackCandidate[] = [];
      const resolvedTrackIds = new Set<string>();

      for (const { candidate } of groupedTracks) {
        const tidalTrackId = await trackResolver(candidate);

        if (tidalTrackId === null) {
          skippedTracks.push(candidate);
          continue;
        }

        resolvedTrackIds.add(tidalTrackId);
      }

      const trackBatches = chunkArray(Array.from(resolvedTrackIds), TIDAL_PLAYLIST_TRACK_BATCH_SIZE);

      for (const batch of trackBatches) {
        await addTidalPlaylistTracks({
          accessToken: tidalAccessToken,
          countryCode,
          playlistId: tidalResponse.data.id,
          trackIds: batch,
        });
      }

      transfers.push({
        skippedTracks,
        spotifyPlaylist,
        tidalPlaylist: tidalResponse.data,
        transferredTrackIds: Array.from(resolvedTrackIds),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown playlist transfer error";
      throw new Error(`Failed to transfer playlist "${spotifyPlaylist.name}": ${message}`);
    }
  }

  return transfers;
};

export const transferSelectedPlaylists = async ({
  spotifyPlaylists,
  spotifyAccessToken,
  tidalAccessToken,
  countryCode,
  limit,
  resolveTidalTrackId,
}: {
  spotifyPlaylists: SpotifyPlaylist[];
  spotifyAccessToken: string;
  tidalAccessToken: string;
  countryCode?: string;
  limit?: number;
  resolveTidalTrackId?: (track: TidalTrackCandidate) => Promise<string | null>;
}): Promise<PlaylistTransferResult[]> => {
  const transfers: PlaylistTransferResult[] = [];
  const trackResolver =
    resolveTidalTrackId ??
    ((track: TidalTrackCandidate) =>
      resolveTidalTrackIdFromSpotifyTrack(track, tidalAccessToken, countryCode));

  for (const spotifyPlaylist of spotifyPlaylists) {
    try {
      const tidalPlaylistInput = mapSpotifyPlaylistToTidalPlaylistInput(spotifyPlaylist);
      const tidalResponse = await createTidalPlaylist({
        accessToken: tidalAccessToken,
        ...tidalPlaylistInput,
      });
      const spotifyPlaylistTracks = await getAllPlaylistTracks(
        spotifyAccessToken,
        spotifyPlaylist.id,
        limit,
      );
      const groupedTracks: SpotifyTrackGrouping[] = spotifyPlaylistTracks
        .filter((playlistTrack) => playlistTrack.track !== null && !playlistTrack.is_local)
        .map((playlistTrack) => ({
          candidate: mapSpotifyTrackToTidalCandidate(playlistTrack.track as SpotifyTrack),
          source: playlistTrack.track as SpotifyTrack,
        }));
      const skippedTracks: TidalTrackCandidate[] = [];
      const resolvedTrackIds = new Set<string>();

      for (const { candidate } of groupedTracks) {
        const tidalTrackId = await trackResolver(candidate);

        if (tidalTrackId === null) {
          skippedTracks.push(candidate);
          continue;
        }

        resolvedTrackIds.add(tidalTrackId);
      }

      const trackBatches = chunkArray(Array.from(resolvedTrackIds), TIDAL_PLAYLIST_TRACK_BATCH_SIZE);

      for (const batch of trackBatches) {
        await addTidalPlaylistTracks({
          accessToken: tidalAccessToken,
          countryCode,
          playlistId: tidalResponse.data.id,
          trackIds: batch,
        });
      }

      transfers.push({
        skippedTracks,
        spotifyPlaylist,
        tidalPlaylist: tidalResponse.data,
        transferredTrackIds: Array.from(resolvedTrackIds),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown playlist transfer error";
      throw new Error(`Failed to transfer playlist "${spotifyPlaylist.name}": ${message}`);
    }
  }

  return transfers;
};

export const transferAlbums = async ({
  spotifyAccessToken,
  tidalAccessToken,
  tidalUserId,
  countryCode,
  limit,
  resolveTidalAlbumId,
}: TransferAlbumsOptions): Promise<AlbumTransferResult> => {
  const spotifyAlbums = await getAllUserSavedAlbums(spotifyAccessToken, limit);
  const groupedAlbums: SpotifyAlbumGrouping[] = spotifyAlbums.map((savedAlbum) => ({
    candidate: mapSpotifySavedAlbumToTidalCandidate(savedAlbum),
    source: savedAlbum,
  }));

  const transferredAlbumIds: string[] = [];
  const skipped: TidalAlbumCandidate[] = [];
  const resolvedAlbumIds = new Set<string>();
  const albumResolver =
    resolveTidalAlbumId ??
    ((album: TidalAlbumCandidate) =>
      resolveTidalAlbumIdFromSpotifyAlbum(album, tidalAccessToken, countryCode));

  for (const { candidate } of groupedAlbums) {
    const tidalAlbumId = await albumResolver(candidate);

    if (tidalAlbumId === null) {
      skipped.push(candidate);
      continue;
    }

    resolvedAlbumIds.add(tidalAlbumId);
  }

  const batches = chunkArray(Array.from(resolvedAlbumIds), TIDAL_ALBUM_BATCH_SIZE);

  for (const batch of batches) {
    await saveTidalAlbums({
      accessToken: tidalAccessToken,
      albumIds: batch,
      countryCode,
      userId: tidalUserId,
    });

    transferredAlbumIds.push(...batch);
  }

  return {
    requested: groupedAlbums.map(({ candidate }) => candidate),
    skipped,
    transferredAlbumIds,
  };
};

export const transferSelectedAlbums = async ({
  spotifyAlbums,
  tidalAccessToken,
  tidalUserId,
  countryCode,
  resolveTidalAlbumId,
}: {
  spotifyAlbums: SpotifySavedAlbum[];
  tidalAccessToken: string;
  tidalUserId: string;
  countryCode?: string;
  resolveTidalAlbumId?: (album: TidalAlbumCandidate) => Promise<string | null>;
}): Promise<AlbumTransferResult> => {
  const groupedAlbums: SpotifyAlbumGrouping[] = spotifyAlbums.map((savedAlbum) => ({
    candidate: mapSpotifySavedAlbumToTidalCandidate(savedAlbum),
    source: savedAlbum,
  }));

  const transferredAlbumIds: string[] = [];
  const skipped: TidalAlbumCandidate[] = [];
  const resolvedAlbumIds = new Set<string>();
  const albumResolver =
    resolveTidalAlbumId ??
    ((album: TidalAlbumCandidate) =>
      resolveTidalAlbumIdFromSpotifyAlbum(album, tidalAccessToken, countryCode));

  for (const { candidate } of groupedAlbums) {
    const tidalAlbumId = await albumResolver(candidate);

    if (tidalAlbumId === null) {
      skipped.push(candidate);
      continue;
    }

    resolvedAlbumIds.add(tidalAlbumId);
  }

  const batches = chunkArray(Array.from(resolvedAlbumIds), TIDAL_ALBUM_BATCH_SIZE);

  for (const batch of batches) {
    await saveTidalAlbums({
      accessToken: tidalAccessToken,
      albumIds: batch,
      countryCode,
      userId: tidalUserId,
    });

    transferredAlbumIds.push(...batch);
  }

  return {
    requested: groupedAlbums.map(({ candidate }) => candidate),
    skipped,
    transferredAlbumIds,
  };
};

export const transferSelectedArtists = async ({
  spotifyArtists,
  tidalAccessToken,
  tidalUserId,
  countryCode,
  resolveTidalArtistId,
}: {
  spotifyArtists: SpotifyArtist[];
  tidalAccessToken: string;
  tidalUserId: string;
  countryCode?: string;
  resolveTidalArtistId?: (artist: TidalArtistCandidate) => Promise<string | null>;
}): Promise<ArtistTransferResult> => {
  const groupedArtists: SpotifyArtistGrouping[] = spotifyArtists.map((artist) => ({
    candidate: mapSpotifyArtistToTidalCandidate(artist),
    source: artist,
  }));
  const transferredArtistIds: string[] = [];
  const skipped: TidalArtistCandidate[] = [];
  const resolvedArtistIds = new Set<string>();
  const artistResolver =
    resolveTidalArtistId ??
    ((artist: TidalArtistCandidate) =>
      resolveTidalArtistIdFromSpotifyArtist(artist, tidalAccessToken, countryCode));

  for (const { candidate } of groupedArtists) {
    const tidalArtistId = await artistResolver(candidate);

    if (tidalArtistId === null) {
      skipped.push(candidate);
      continue;
    }

    resolvedArtistIds.add(tidalArtistId);
  }

  const batches = chunkArray(Array.from(resolvedArtistIds), TIDAL_ALBUM_BATCH_SIZE);

  for (const batch of batches) {
    await saveTidalArtists({
      accessToken: tidalAccessToken,
      artistIds: batch,
      countryCode,
      userId: tidalUserId,
    });

    transferredArtistIds.push(...batch);
  }

  return {
    requested: groupedArtists.map(({ candidate }) => candidate),
    skipped,
    transferredArtistIds,
  };
};
