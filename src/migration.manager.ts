import {
  getAllFollowedArtists,
  getAllUserPlaylists,
  getAllUserSavedAlbums,
  iteratePlaylistTracks,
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
  TidalAlbumCandidate,
  TidalArtistCandidate,
  TidalTrackCandidate,
  TidalPlaylistInput,
  TransferProgressReporter,
  TransferStopChecker,
  TransferAlbumsOptions,
  TransferPlaylistsOptions,
} from "./types/migration.types";
import { SpotifyArtist, SpotifyPlaylist, SpotifySavedAlbum, SpotifyTrack } from "./types/spotify.types";
import { TidalArtist } from "./types/tidal.types";

const TIDAL_COLLECTION_BATCH_SIZE = 20;
const TIDAL_PLAYLIST_TRACK_BATCH_SIZE = 20;
const TIDAL_PLAYLIST_NAME_MAX_LENGTH = 100;
const TIDAL_PLAYLIST_DESCRIPTION_MAX_LENGTH = 500;
const TRANSFER_CANCELLED_MESSAGE = "Transfer stopped by user";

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

const createProgressTracker = (onProgress?: TransferProgressReporter) => {
  let completedSteps = 0;
  let totalSteps = 0;

  const emit = async (
    phase: string,
    detail: string,
    options?: {
      logMessage?: string;
      logPayload?: unknown;
    },
  ): Promise<void> => {
    if (!onProgress) {
      return;
    }

    await onProgress({
      completedSteps,
      detail,
      logMessage: options?.logMessage,
      logPayload: options?.logPayload,
      phase,
      totalSteps,
    });
  };

  return {
    plan: async (steps: number, phase: string, detail: string): Promise<void> => {
      totalSteps += steps;
      await emit(phase, detail);
    },
    step: async (
      phase: string,
      detail: string,
      options?: {
        logMessage?: string;
        logPayload?: unknown;
      },
    ): Promise<void> => {
      completedSteps += 1;
      await emit(phase, detail, options);
    },
  };
};

const throwIfStopped = async (shouldStop?: TransferStopChecker): Promise<void> => {
  if ((await shouldStop?.()) === true) {
    throw new Error(TRANSFER_CANCELLED_MESSAGE);
  }
};

const transferPlaylistTracks = async ({
  spotifyAccessToken,
  spotifyPlaylist,
  tidalAccessToken,
  countryCode,
  limit,
  onProgress,
  shouldStop,
  resolveTidalTrackId,
}: {
  spotifyAccessToken: string;
  spotifyPlaylist: SpotifyPlaylist;
  tidalAccessToken: string;
  countryCode?: string;
  limit?: number;
  onProgress?: TransferProgressReporter;
  shouldStop?: TransferStopChecker;
  resolveTidalTrackId?: (track: TidalTrackCandidate) => Promise<string | null>;
}): Promise<PlaylistTransferResult> => {
  const progress = createProgressTracker(onProgress);
  const trackResolver =
    resolveTidalTrackId ??
    ((track: TidalTrackCandidate) =>
      resolveTidalTrackIdFromSpotifyTrack(track, tidalAccessToken, countryCode));
  const tidalPlaylistInput = mapSpotifyPlaylistToTidalPlaylistInput(spotifyPlaylist);
  const skippedTracks: TidalTrackCandidate[] = [];
  const transferredTrackIds: string[] = [];
  const pendingTrackIds: string[] = [];
  let uploadedBatchCount = 0;

  await progress.plan(
    spotifyPlaylist.tracks.total + 1,
    "playlists",
    `Preparing ${spotifyPlaylist.name}`,
  );

  const tidalResponse = await createTidalPlaylist({
    accessToken: tidalAccessToken,
    ...tidalPlaylistInput,
  });
  await progress.step("playlists", `Created TIDAL playlist ${tidalPlaylistInput.name}`, {
    logMessage: `TIDAL playlist created for ${spotifyPlaylist.name}`,
    logPayload: tidalResponse,
  });

  const flushPendingTrackIds = async (): Promise<void> => {
    await throwIfStopped(shouldStop);

    if (pendingTrackIds.length === 0) {
      return;
    }

    uploadedBatchCount += 1;
    await progress.plan(1, "playlists", `Uploading track batch ${uploadedBatchCount} for ${spotifyPlaylist.name}`);
    const batch = pendingTrackIds.splice(0, pendingTrackIds.length);
    const tidalBatchResponse = await addTidalPlaylistTracks({
      accessToken: tidalAccessToken,
      countryCode,
      playlistId: tidalResponse.data.id,
      trackIds: batch,
    });
    await progress.step("playlists", `Uploaded track batch ${uploadedBatchCount} for ${spotifyPlaylist.name}`, {
      logMessage: `TIDAL playlist track batch ${uploadedBatchCount} for ${spotifyPlaylist.name}`,
      logPayload: tidalBatchResponse ?? null,
    });
  };

  for await (const playlistTrackPage of iteratePlaylistTracks(
    spotifyAccessToken,
    spotifyPlaylist.id,
    limit,
  )) {
    await throwIfStopped(shouldStop);

    for (const playlistTrack of playlistTrackPage) {
      await throwIfStopped(shouldStop);

      if (playlistTrack.track === null || playlistTrack.is_local) {
        await progress.step("playlists", `Skipped unavailable track in ${spotifyPlaylist.name}`);
        continue;
      }

      const candidate = mapSpotifyTrackToTidalCandidate(playlistTrack.track);
      const tidalTrackId = await trackResolver(candidate);

      if (tidalTrackId === null) {
        skippedTracks.push(candidate);
        await progress.step("playlists", `Skipped track ${candidate.name}`);
        continue;
      }

      pendingTrackIds.push(tidalTrackId);
      transferredTrackIds.push(tidalTrackId);
      await progress.step("playlists", `Matched track ${candidate.name}`);

      if (pendingTrackIds.length === TIDAL_PLAYLIST_TRACK_BATCH_SIZE) {
        await flushPendingTrackIds();
      }
    }
  }

  await flushPendingTrackIds();

  return {
    skippedTracks,
    spotifyPlaylist,
    tidalPlaylist: tidalResponse.data,
    transferredTrackIds,
  };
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

const getIncludedTidalArtist = (
  response: { included?: unknown[] },
  artistId: string,
): TidalArtist | undefined => {
  return response.included?.find((includedItem): includedItem is TidalArtist => {
    if (includedItem === null || typeof includedItem !== "object") {
      return false;
    }

    const possibleArtist = includedItem as Partial<TidalArtist>;
    return possibleArtist.id === artistId && possibleArtist.type === "artists";
  });
};

const getTidalArtistName = (
  response: { included?: unknown[] },
  artist: TidalArtist,
): string | undefined => {
  return artist.attributes?.name ?? getIncludedTidalArtist(response, artist.id)?.attributes?.name;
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
  const query = buildTidalArtistSearchQuery(artist);
  console.log("[artist transfer] resolving artist", {
    countryCode,
    query,
    spotifyArtistId: artist.spotifyArtistId,
    spotifyUri: artist.spotifyUri,
  });

  const response = await searchTidalArtists({
    accessToken: tidalAccessToken,
    countryCode,
    query,
  });

  console.log("[artist transfer] search results", {
    count: response.data.length,
    query,
    results: response.data.slice(0, 5).map((tidalArtist) => ({
      id: tidalArtist.id,
      name: getTidalArtistName(response, tidalArtist),
      type: tidalArtist.type,
    })),
    spotifyArtistId: artist.spotifyArtistId,
  });

  if (response.data.length === 0) {
    console.log("[artist transfer] no TIDAL match", {
      name: artist.name,
      spotifyArtistId: artist.spotifyArtistId,
    });
    return null;
  }

  const normalizedName = normalizeText(artist.name);

  const exactNameMatch = response.data.find((tidalArtist) => {
    const tidalName = getTidalArtistName(response, tidalArtist);
    return tidalName !== undefined && normalizeText(tidalName) === normalizedName;
  });

  const selectedArtist = exactNameMatch ?? response.data[0] ?? null;
  const selectedArtistName = selectedArtist ? getTidalArtistName(response, selectedArtist) : undefined;
  console.log("[artist transfer] selected TIDAL artist", {
    matchedBy: exactNameMatch ? "exact-name" : "first-result",
    spotifyArtistId: artist.spotifyArtistId,
    spotifyName: artist.name,
    tidalArtistId: selectedArtist?.id ?? null,
    tidalName: selectedArtistName,
  });

  return selectedArtist?.id ?? null;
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
  onProgress,
  shouldStop,
  resolveTidalArtistId,
}: {
  spotifyAccessToken: string;
  tidalAccessToken: string;
  tidalUserId: string;
  countryCode?: string;
  limit?: number;
  onProgress?: TransferProgressReporter;
  shouldStop?: TransferStopChecker;
  resolveTidalArtistId?: (artist: TidalArtistCandidate) => Promise<string | null>;
}): Promise<ArtistTransferResult> => {
  const groupedArtists = await mapFollowedSpotifyArtistsToTidalCandidates(spotifyAccessToken, limit);
  const transferredArtistIds: string[] = [];
  const skipped: TidalArtistCandidate[] = [];
  const pendingArtistIds: string[] = [];
  const progress = createProgressTracker(onProgress);
  const artistResolver =
    resolveTidalArtistId ??
    ((artist: TidalArtistCandidate) =>
      resolveTidalArtistIdFromSpotifyArtist(artist, tidalAccessToken, countryCode));

  console.log("[artist transfer] starting followed artist transfer", {
    countryCode,
    limit,
    spotifyArtistCount: groupedArtists.length,
    tidalUserId,
  });

  await progress.plan(groupedArtists.length, "artists", "Matching Spotify artists in TIDAL");

  for (const { candidate } of groupedArtists) {
    await throwIfStopped(shouldStop);
    const tidalArtistId = await artistResolver(candidate);

    if (tidalArtistId === null) {
      skipped.push(candidate);
      await progress.step("artists", `Skipped artist ${candidate.name}`);
      continue;
    }

    pendingArtistIds.push(tidalArtistId);
    await progress.step("artists", `Matched artist ${candidate.name}`);

    if (pendingArtistIds.length === TIDAL_COLLECTION_BATCH_SIZE) {
      const batch = pendingArtistIds.splice(0, pendingArtistIds.length);
      console.log("[artist transfer] flushing artist batch", {
        artistIds: batch,
        batchSize: batch.length,
        countryCode,
        tidalUserId,
      });
      await progress.plan(1, "artists", "Saving matched artists to your TIDAL collection");
      const tidalResponse = await saveTidalArtists({
        accessToken: tidalAccessToken,
        artistIds: batch,
        countryCode,
        userId: tidalUserId,
      });

      transferredArtistIds.push(...batch);
      await progress.step("artists", `Saved artist batch of ${batch.length}`, {
        logMessage: `TIDAL artist save batch of ${batch.length}`,
        logPayload: tidalResponse ?? null,
      });
    }
  }

  if (pendingArtistIds.length > 0) {
    const batch = pendingArtistIds.splice(0, pendingArtistIds.length);
    console.log("[artist transfer] flushing final artist batch", {
      artistIds: batch,
      batchSize: batch.length,
      countryCode,
      tidalUserId,
    });
    await progress.plan(1, "artists", "Saving matched artists to your TIDAL collection");
    const tidalResponse = await saveTidalArtists({
      accessToken: tidalAccessToken,
      artistIds: batch,
      countryCode,
      userId: tidalUserId,
    });

    transferredArtistIds.push(...batch);
    await progress.step("artists", `Saved artist batch of ${batch.length}`, {
      logMessage: `TIDAL artist save batch of ${batch.length}`,
      logPayload: tidalResponse ?? null,
    });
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
  onProgress,
  shouldStop,
  resolveTidalTrackId,
}: TransferPlaylistsOptions): Promise<PlaylistTransferResult[]> => {
  const spotifyPlaylists = await getAllUserPlaylists(spotifyAccessToken, limit);
  const transfers: PlaylistTransferResult[] = [];

  for (const spotifyPlaylist of spotifyPlaylists) {
    try {
      const transfer = await transferPlaylistTracks({
        countryCode,
        limit,
        onProgress,
        resolveTidalTrackId,
        shouldStop,
        spotifyAccessToken,
        spotifyPlaylist,
        tidalAccessToken,
      });
      transfers.push(transfer);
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
  onProgress,
  shouldStop,
  resolveTidalTrackId,
}: {
  spotifyPlaylists: SpotifyPlaylist[];
  spotifyAccessToken: string;
  tidalAccessToken: string;
  countryCode?: string;
  limit?: number;
  onProgress?: TransferProgressReporter;
  shouldStop?: TransferStopChecker;
  resolveTidalTrackId?: (track: TidalTrackCandidate) => Promise<string | null>;
}): Promise<PlaylistTransferResult[]> => {
  const transfers: PlaylistTransferResult[] = [];

  for (const spotifyPlaylist of spotifyPlaylists) {
    try {
      const transfer = await transferPlaylistTracks({
        countryCode,
        limit,
        onProgress,
        resolveTidalTrackId,
        shouldStop,
        spotifyAccessToken,
        spotifyPlaylist,
        tidalAccessToken,
      });
      transfers.push(transfer);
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
  onProgress,
  shouldStop,
  resolveTidalAlbumId,
}: TransferAlbumsOptions): Promise<AlbumTransferResult> => {
  const spotifyAlbums = await getAllUserSavedAlbums(spotifyAccessToken, limit);
  const groupedAlbums: SpotifyAlbumGrouping[] = spotifyAlbums.map((savedAlbum) => ({
    candidate: mapSpotifySavedAlbumToTidalCandidate(savedAlbum),
    source: savedAlbum,
  }));

  const transferredAlbumIds: string[] = [];
  const skipped: TidalAlbumCandidate[] = [];
  const pendingAlbumIds: string[] = [];
  const progress = createProgressTracker(onProgress);
  const albumResolver =
    resolveTidalAlbumId ??
    ((album: TidalAlbumCandidate) =>
      resolveTidalAlbumIdFromSpotifyAlbum(album, tidalAccessToken, countryCode));

  await progress.plan(groupedAlbums.length, "albums", "Matching Spotify albums in TIDAL");

  for (const { candidate } of groupedAlbums) {
    await throwIfStopped(shouldStop);
    const tidalAlbumId = await albumResolver(candidate);

    if (tidalAlbumId === null) {
      skipped.push(candidate);
      await progress.step("albums", `Skipped album ${candidate.name}`);
      continue;
    }

    pendingAlbumIds.push(tidalAlbumId);
    await progress.step("albums", `Matched album ${candidate.name}`);

    if (pendingAlbumIds.length === TIDAL_COLLECTION_BATCH_SIZE) {
      const batch = pendingAlbumIds.splice(0, pendingAlbumIds.length);
      await progress.plan(1, "albums", "Saving matched albums to your TIDAL collection");
      const tidalResponse = await saveTidalAlbums({
        accessToken: tidalAccessToken,
        albumIds: batch,
        countryCode,
        userId: tidalUserId,
      });

      transferredAlbumIds.push(...batch);
      await progress.step("albums", `Saved album batch of ${batch.length}`, {
        logMessage: `TIDAL album save batch of ${batch.length}`,
        logPayload: tidalResponse ?? null,
      });
    }
  }

  if (pendingAlbumIds.length > 0) {
    const batch = pendingAlbumIds.splice(0, pendingAlbumIds.length);
    await progress.plan(1, "albums", "Saving matched albums to your TIDAL collection");
    const tidalResponse = await saveTidalAlbums({
      accessToken: tidalAccessToken,
      albumIds: batch,
      countryCode,
      userId: tidalUserId,
    });

    transferredAlbumIds.push(...batch);
    await progress.step("albums", `Saved album batch of ${batch.length}`, {
      logMessage: `TIDAL album save batch of ${batch.length}`,
      logPayload: tidalResponse ?? null,
    });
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
  onProgress,
  shouldStop,
  resolveTidalAlbumId,
}: {
  spotifyAlbums: SpotifySavedAlbum[];
  tidalAccessToken: string;
  tidalUserId: string;
  countryCode?: string;
  onProgress?: TransferProgressReporter;
  shouldStop?: TransferStopChecker;
  resolveTidalAlbumId?: (album: TidalAlbumCandidate) => Promise<string | null>;
}): Promise<AlbumTransferResult> => {
  const groupedAlbums: SpotifyAlbumGrouping[] = spotifyAlbums.map((savedAlbum) => ({
    candidate: mapSpotifySavedAlbumToTidalCandidate(savedAlbum),
    source: savedAlbum,
  }));

  const transferredAlbumIds: string[] = [];
  const skipped: TidalAlbumCandidate[] = [];
  const pendingAlbumIds: string[] = [];
  const progress = createProgressTracker(onProgress);
  const albumResolver =
    resolveTidalAlbumId ??
    ((album: TidalAlbumCandidate) =>
      resolveTidalAlbumIdFromSpotifyAlbum(album, tidalAccessToken, countryCode));

  await progress.plan(groupedAlbums.length, "albums", "Matching selected albums in TIDAL");

  for (const { candidate } of groupedAlbums) {
    await throwIfStopped(shouldStop);
    const tidalAlbumId = await albumResolver(candidate);

    if (tidalAlbumId === null) {
      skipped.push(candidate);
      await progress.step("albums", `Skipped album ${candidate.name}`);
      continue;
    }

    pendingAlbumIds.push(tidalAlbumId);
    await progress.step("albums", `Matched album ${candidate.name}`);

    if (pendingAlbumIds.length === TIDAL_COLLECTION_BATCH_SIZE) {
      const batch = pendingAlbumIds.splice(0, pendingAlbumIds.length);
      await progress.plan(1, "albums", "Saving matched albums to your TIDAL collection");
      const tidalResponse = await saveTidalAlbums({
        accessToken: tidalAccessToken,
        albumIds: batch,
        countryCode,
        userId: tidalUserId,
      });

      transferredAlbumIds.push(...batch);
      await progress.step("albums", `Saved album batch of ${batch.length}`, {
        logMessage: `TIDAL album save batch of ${batch.length}`,
        logPayload: tidalResponse ?? null,
      });
    }
  }

  if (pendingAlbumIds.length > 0) {
    const batch = pendingAlbumIds.splice(0, pendingAlbumIds.length);
    await progress.plan(1, "albums", "Saving matched albums to your TIDAL collection");
    const tidalResponse = await saveTidalAlbums({
      accessToken: tidalAccessToken,
      albumIds: batch,
      countryCode,
      userId: tidalUserId,
    });

    transferredAlbumIds.push(...batch);
    await progress.step("albums", `Saved album batch of ${batch.length}`, {
      logMessage: `TIDAL album save batch of ${batch.length}`,
      logPayload: tidalResponse ?? null,
    });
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
  onProgress,
  shouldStop,
  resolveTidalArtistId,
}: {
  spotifyArtists: SpotifyArtist[];
  tidalAccessToken: string;
  tidalUserId: string;
  countryCode?: string;
  onProgress?: TransferProgressReporter;
  shouldStop?: TransferStopChecker;
  resolveTidalArtistId?: (artist: TidalArtistCandidate) => Promise<string | null>;
}): Promise<ArtistTransferResult> => {
  const groupedArtists: SpotifyArtistGrouping[] = spotifyArtists.map((artist) => ({
    candidate: mapSpotifyArtistToTidalCandidate(artist),
    source: artist,
  }));
  const transferredArtistIds: string[] = [];
  const skipped: TidalArtistCandidate[] = [];
  const pendingArtistIds: string[] = [];
  const progress = createProgressTracker(onProgress);
  const artistResolver =
    resolveTidalArtistId ??
    ((artist: TidalArtistCandidate) =>
      resolveTidalArtistIdFromSpotifyArtist(artist, tidalAccessToken, countryCode));

  console.log("[artist transfer] starting selected artist transfer", {
    countryCode,
    selectedArtists: groupedArtists.map(({ candidate }) => ({
      name: candidate.name,
      spotifyArtistId: candidate.spotifyArtistId,
      spotifyUri: candidate.spotifyUri,
    })),
    spotifyArtistCount: groupedArtists.length,
    tidalUserId,
  });

  await progress.plan(groupedArtists.length, "artists", "Matching selected artists in TIDAL");

  for (const { candidate } of groupedArtists) {
    await throwIfStopped(shouldStop);
    const tidalArtistId = await artistResolver(candidate);

    if (tidalArtistId === null) {
      skipped.push(candidate);
      await progress.step("artists", `Skipped artist ${candidate.name}`);
      continue;
    }

    pendingArtistIds.push(tidalArtistId);
    await progress.step("artists", `Matched artist ${candidate.name}`);

    if (pendingArtistIds.length === TIDAL_COLLECTION_BATCH_SIZE) {
      const batch = pendingArtistIds.splice(0, pendingArtistIds.length);
      console.log("[artist transfer] flushing selected artist batch", {
        artistIds: batch,
        batchSize: batch.length,
        countryCode,
        tidalUserId,
      });
      await progress.plan(1, "artists", "Saving matched artists to your TIDAL collection");
      const tidalResponse = await saveTidalArtists({
        accessToken: tidalAccessToken,
        artistIds: batch,
        countryCode,
        userId: tidalUserId,
      });

      transferredArtistIds.push(...batch);
      await progress.step("artists", `Saved artist batch of ${batch.length}`, {
        logMessage: `TIDAL artist save batch of ${batch.length}`,
        logPayload: tidalResponse ?? null,
      });
    }
  }

  if (pendingArtistIds.length > 0) {
    const batch = pendingArtistIds.splice(0, pendingArtistIds.length);
    console.log("[artist transfer] flushing final selected artist batch", {
      artistIds: batch,
      batchSize: batch.length,
      countryCode,
      tidalUserId,
    });
    await progress.plan(1, "artists", "Saving matched artists to your TIDAL collection");
    const tidalResponse = await saveTidalArtists({
      accessToken: tidalAccessToken,
      artistIds: batch,
      countryCode,
      userId: tidalUserId,
    });

    transferredArtistIds.push(...batch);
    await progress.step("artists", `Saved artist batch of ${batch.length}`, {
      logMessage: `TIDAL artist save batch of ${batch.length}`,
      logPayload: tidalResponse ?? null,
    });
  }

  return {
    requested: groupedArtists.map(({ candidate }) => candidate),
    skipped,
    transferredArtistIds,
  };
};
