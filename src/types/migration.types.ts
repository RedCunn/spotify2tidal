import { SpotifyArtist, SpotifyPlaylist, SpotifySavedAlbum, SpotifyTrack } from "./spotify.types";
import { TidalPlaylist } from "./tidal.types";

export interface TidalPlaylistInput {
  name: string;
  description?: string;
  public?: boolean;
}

export interface TidalAlbumCandidate {
  spotifyAlbumId: string;
  spotifyUri: string;
  name: string;
  artistNames: string[];
  releaseDate: string;
}

export interface TidalTrackCandidate {
  spotifyTrackId: string;
  spotifyUri: string;
  name: string;
  artistNames: string[];
  albumName: string;
  releaseDate: string;
  durationMs: number;
}

export interface TidalArtistCandidate {
  spotifyArtistId: string;
  spotifyUri: string;
  name: string;
  genres: string[];
  popularity: number;
}

export interface TransferPlaylistsOptions {
  spotifyAccessToken: string;
  tidalAccessToken: string;
  countryCode?: string;
  limit?: number;
  onProgress?: TransferProgressReporter;
  shouldStop?: TransferStopChecker;
  resolveTidalTrackId?: (track: TidalTrackCandidate) => Promise<string | null>;
}

export interface TransferAlbumsOptions {
  spotifyAccessToken: string;
  tidalAccessToken: string;
  tidalUserId: string;
  countryCode?: string;
  limit?: number;
  onProgress?: TransferProgressReporter;
  shouldStop?: TransferStopChecker;
  resolveTidalAlbumId?: (album: TidalAlbumCandidate) => Promise<string | null>;
}

export interface TransferProgressUpdate {
  completedSteps: number;
  detail: string;
  logMessage?: string;
  logPayload?: unknown;
  phase: string;
  totalSteps: number;
}

export type TransferProgressReporter = (
  update: TransferProgressUpdate,
) => void | Promise<void>;

export type TransferStopChecker = () => boolean | Promise<boolean>;

export interface PlaylistTransferResult {
  spotifyPlaylist: SpotifyPlaylist;
  tidalPlaylist: TidalPlaylist;
  transferredTrackIds: string[];
  skippedTracks: TidalTrackCandidate[];
}

export interface AlbumTransferResult {
  requested: TidalAlbumCandidate[];
  transferredAlbumIds: string[];
  skipped: TidalAlbumCandidate[];
}

export interface ArtistTransferResult {
  requested: TidalArtistCandidate[];
  transferredArtistIds: string[];
  skipped: TidalArtistCandidate[];
}

export interface MigrationReport {
  playlists?: PlaylistTransferResult[];
  albums?: AlbumTransferResult;
  artists?: ArtistTransferResult;
}

export interface SpotifyAlbumGrouping {
  source: SpotifySavedAlbum;
  candidate: TidalAlbumCandidate;
}

export interface SpotifyTrackGrouping {
  source: SpotifyTrack;
  candidate: TidalTrackCandidate;
}

export interface SpotifyArtistGrouping {
  source: SpotifyArtist;
  candidate: TidalArtistCandidate;
}
