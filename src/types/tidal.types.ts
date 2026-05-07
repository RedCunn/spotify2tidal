export type TidalPlaylistAccessType = "PUBLIC" | "UNLISTED";

export interface TidalRequestOptions {
  accessToken: string;
  countryCode?: string;
}

export interface TidalAlbumSearchOptions extends TidalRequestOptions {
  query: string;
  include?: string;
}

export interface TidalTrackSearchOptions extends TidalRequestOptions {
  query: string;
  include?: string;
}

export interface TidalArtistSearchOptions extends TidalRequestOptions {
  query: string;
  include?: string;
}

export type TidalCollectionRelationship = "albums" | "artists" | "playlists";

export interface TidalCollectionRelationshipOptions extends TidalRequestOptions {
  cursor?: string;
  include?: string;
  relationship: TidalCollectionRelationship;
  userId: string;
}

export interface TidalResourceIdentifier {
  id: string;
  type: string;
}

export interface TidalJsonApiLinks {
  self?: string;
  next?: string;
  prev?: string;
}

export interface TidalJsonApiResponse<TData> {
  data: TData;
  links?: TidalJsonApiLinks;
  included?: unknown[];
  meta?: Record<string, unknown>;
}

export interface TidalJsonApiListResponse<TData> {
  data: TData[];
  links?: TidalJsonApiLinks;
  included?: unknown[];
  meta?: Record<string, unknown>;
}

export interface TidalPlaylistAttributes {
  name: string;
  description?: string;
  accessType: TidalPlaylistAccessType;
  createdAt?: string;
  lastModifiedAt?: string;
}

export interface TidalPlaylist {
  id: string;
  type: "playlists";
  attributes: TidalPlaylistAttributes;
  relationships?: Record<string, unknown>;
  links?: TidalJsonApiLinks;
}

export interface TidalAlbum {
  id: string;
  type: "albums";
  attributes?: {
    title?: string;
    releaseDate?: string;
  };
  relationships?: Record<string, unknown>;
  links?: TidalJsonApiLinks;
}

export interface TidalTrack {
  id: string;
  type: "tracks";
  attributes?: {
    title?: string;
    isrc?: string;
    copyright?: string;
    explicit?: boolean;
    duration?: string;
  };
  relationships?: Record<string, unknown>;
  links?: TidalJsonApiLinks;
}

export interface TidalArtist {
  id: string;
  type: "artists";
  attributes?: {
    name?: string;
    popularity?: number;
  };
  relationships?: Record<string, unknown>;
  links?: TidalJsonApiLinks;
}

export interface TidalAddPlaylistTracksOptions extends TidalRequestOptions {
  playlistId: string;
  trackIds: string[];
}

export interface TidalSaveArtistsOptions extends TidalRequestOptions {
  userId: string;
  artistIds: string[];
}

export interface TidalCreatePlaylistOptions extends TidalRequestOptions {
  name: string;
  description?: string;
  public?: boolean;
}

export interface TidalSaveAlbumsOptions extends TidalRequestOptions {
  userId: string;
  albumIds: string[];
}

export class TidalApiError extends Error {
  status: number;
  details: unknown;

  constructor(message: string, status: number, details: unknown) {
    const detailSuffix =
      details === null || details === undefined
        ? ""
        : typeof details === "string"
          ? `: ${details}`
          : `: ${JSON.stringify(details)}`;

    super(`${message}${detailSuffix}`);
    this.name = "TidalApiError";
    this.status = status;
    this.details = details;
  }
}
