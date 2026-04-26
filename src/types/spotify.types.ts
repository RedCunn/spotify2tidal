export interface SpotifyImage {
  url: string;
  height: number | null;
  width: number | null;
}

export interface SpotifyArtistSummary {
  id: string;
  name: string;
  type: "artist";
  uri: string;
}

export interface SpotifyArtist extends SpotifyArtistSummary {
  followers: {
    href: string | null;
    total: number;
  };
  genres: string[];
  images: SpotifyImage[];
  popularity: number;
}

export interface SpotifyPlaylistOwner {
  display_name: string | null;
  id: string;
  type: "user";
  uri: string;
}

export interface SpotifyPlaylist {
  collaborative: boolean;
  description: string | null;
  id: string;
  images: SpotifyImage[];
  name: string;
  owner: SpotifyPlaylistOwner;
  public: boolean | null;
  snapshot_id: string;
  tracks: {
    href: string;
    total: number;
  };
  type: "playlist";
  uri: string;
}

export interface SpotifyTrackAlbumSummary {
  id: string;
  name: string;
  release_date: string;
  type: "album";
  uri: string;
}

export interface SpotifyTrack {
  album: SpotifyTrackAlbumSummary;
  artists: SpotifyArtistSummary[];
  disc_number: number;
  duration_ms: number;
  explicit: boolean;
  id: string;
  name: string;
  track_number: number;
  type: "track";
  uri: string;
}

export interface SpotifyAlbumTrack {
  artists: SpotifyArtistSummary[];
  disc_number: number;
  duration_ms: number;
  explicit: boolean;
  id: string;
  name: string;
  track_number: number;
  type: "track";
  uri: string;
}

export interface SpotifyPlaylistTrack {
  added_at: string | null;
  is_local: boolean;
  track: SpotifyTrack | null;
}

export interface SpotifyAlbum {
  album_type: string;
  artists: SpotifyArtistSummary[];
  available_markets?: string[];
  id: string;
  images: SpotifyImage[];
  name: string;
  release_date: string;
  release_date_precision: string;
  total_tracks: number;
  type: "album";
  uri: string;
}

export interface SpotifySavedAlbum {
  added_at: string;
  album: SpotifyAlbum;
}

export interface SpotifyPagingResponse<TItem> {
  href: string;
  items: TItem[];
  limit: number;
  next: string | null;
  offset: number;
  previous: string | null;
  total: number;
}

export interface SpotifyRequestOptions {
  accessToken: string;
  limit?: number;
  offset?: number;
}

export interface SpotifyFollowedArtistsRequestOptions {
  accessToken: string;
  after?: string;
  limit?: number;
}

export interface SpotifyCursorPagingResponse<TItem> {
  artists: {
    href: string;
    items: TItem[];
    limit: number;
    next: string | null;
    cursors: {
      after: string | null;
      before?: string | null;
    };
    total?: number;
  };
}

export interface SpotifyPlaylistTracksRequestOptions extends SpotifyRequestOptions {
  playlistId: string;
}

export interface SpotifyAlbumTracksRequestOptions extends SpotifyRequestOptions {
  albumId: string;
}

export class SpotifyApiError extends Error {
  status: number;
  details: unknown;

  constructor(message: string, status: number, details: unknown) {
    super(message);
    this.name = "SpotifyApiError";
    this.status = status;
    this.details = details;
  }
}
