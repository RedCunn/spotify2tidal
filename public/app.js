const { useEffect, useMemo, useState } = React;

const collectionTabs = [
  { id: "playlists", label: "Playlists" },
  { id: "albums", label: "Albums" },
  { id: "artists", label: "Artists" },
];

const workspaceTabs = [
  { id: "browse", label: "Browse" },
  { id: "transfer", label: "TRASBASE SPOTIFY - TIDAL" },
];

const fetchJson = async (url, options) => {
  const response = await fetch(url, options);

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({ error: "request_failed" }));
    throw new Error(errorBody.error ?? `Request failed with status ${response.status}`);
  }

  return response.json();
};

const getItemId = (item) => {
  if ("album" in item) {
    return item.album.id;
  }

  return item.id;
};

const getItemImage = (item) => {
  if ("album" in item) {
    return item.album.images?.[0]?.url ?? "";
  }

  if (item.type === "artist") {
    return item.images?.[0]?.url ?? "";
  }

  return item.images?.[0]?.url ?? "";
};

const getItemTitle = (item) => {
  if ("album" in item) {
    return item.album.name;
  }

  return item.name;
};

const getItemSubtitle = (item) => {
  if ("album" in item) {
    return item.album.artists.map((artist) => artist.name).join(", ");
  }

  if (item.type === "artist") {
    if (item.genres.length > 0) {
      return item.genres.slice(0, 2).join(" / ");
    }

    return `${item.followers.total} followers`;
  }

  return `${item.tracks.total} tracks`;
};

const getSelectedBackgroundImage = (item) => {
  if (!item) {
    return "";
  }

  return getItemImage(item);
};

const getTrackKey = (track) => {
  if ("track" in track) {
    return track.track?.id ?? `${track.added_at ?? "local"}-${track.is_local}`;
  }

  return track.id;
};

const getTrackTitle = (track) => {
  if ("track" in track) {
    return track.track?.name ?? "Local or unavailable track";
  }

  return track.name;
};

const getTrackSubtitle = (track) => {
  if ("track" in track) {
    if (!track.track) {
      return "Track details unavailable";
    }

    return track.track.artists.map((artist) => artist.name).join(", ");
  }

  return track.artists.map((artist) => artist.name).join(", ");
};

const formatDuration = (durationMs) => {
  const totalSeconds = Math.floor(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
};

const getTrackDuration = (track) => {
  if ("track" in track) {
    return track.track ? formatDuration(track.track.duration_ms) : "";
  }

  return formatDuration(track.duration_ms);
};

const LibraryGrid = ({ activeId, items, emptyLabel, onSelect }) => {
  if (items.length === 0) {
    return <p className="empty-state">{emptyLabel}</p>;
  }

  return (
    <div className="media-grid">
      {items.map((item) => (
        <button
          className={activeId === getItemId(item) ? "media-item is-active" : "media-item"}
          key={getItemId(item)}
          onClick={() => onSelect(item)}
          type="button"
        >
          <div className="media-artwork">
            {getItemImage(item) ? (
              <img alt={getItemTitle(item)} src={getItemImage(item)} />
            ) : (
              <div className="media-placeholder">{getItemTitle(item).slice(0, 1)}</div>
            )}
          </div>
          <div className="media-copy">
            <h2>{getItemTitle(item)}</h2>
            <p>{getItemSubtitle(item)}</p>
          </div>
        </button>
      ))}
    </div>
  );
};

const SelectableGrid = ({ items, emptyLabel, onToggle, selectedIds }) => {
  if (items.length === 0) {
    return <p className="empty-state">{emptyLabel}</p>;
  }

  return (
    <div className="media-grid">
      {items.map((item) => {
        const itemId = getItemId(item);
        const isSelected = selectedIds.includes(itemId);

        return (
          <button
            className={isSelected ? "media-item is-selected" : "media-item"}
            key={itemId}
            onClick={() => onToggle(itemId)}
            type="button"
          >
            <div className="media-artwork">
              {getItemImage(item) ? (
                <img alt={getItemTitle(item)} src={getItemImage(item)} />
              ) : (
                <div className="media-placeholder">{getItemTitle(item).slice(0, 1)}</div>
              )}
              <span className={isSelected ? "selection-badge is-selected" : "selection-badge"}>
                {isSelected ? "Selected" : "Select"}
              </span>
            </div>
            <div className="media-copy">
              <h2>{getItemTitle(item)}</h2>
              <p>{getItemSubtitle(item)}</p>
            </div>
          </button>
        );
      })}
    </div>
  );
};

const TrackPanel = ({ item, tracks, type }) => {
  if (!item) {
    return (
      <section className="detail-panel">
        <p className="empty-state">
          Select a {type === "playlists" ? "playlist" : type === "albums" ? "saved album" : "followed artist"} to view its details.
        </p>
      </section>
    );
  }

  const title = getItemTitle(item);
  const subtitle = getItemSubtitle(item);

  if (type === "artists") {
    return (
      <section className="detail-panel">
        <div className="detail-header">
          <div>
            <p className="detail-kicker">Followed Artist</p>
            <h2>{title}</h2>
            <p className="detail-subtitle">{subtitle}</p>
          </div>
        </div>
        <div className="artist-meta">
          <div className="artist-metric">
            <span className="artist-metric-label">Followers</span>
            <strong>{item.followers.total.toLocaleString()}</strong>
          </div>
          <div className="artist-metric">
            <span className="artist-metric-label">Popularity</span>
            <strong>{item.popularity}</strong>
          </div>
        </div>
        <div className="genre-list">
          {item.genres.length > 0 ? (
            item.genres.map((genre) => (
              <span className="genre-chip" key={genre}>
                {genre}
              </span>
            ))
          ) : (
            <p className="empty-state">No genre metadata available for this artist.</p>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="detail-panel">
      <div className="detail-header">
        <div>
          <p className="detail-kicker">{type === "playlists" ? "Playlist Tracks" : "Album Tracks"}</p>
          <h2>{title}</h2>
          <p className="detail-subtitle">{subtitle}</p>
        </div>
      </div>
      {tracks.length === 0 ? (
        <p className="empty-state">No tracks to display.</p>
      ) : (
        <ol className="track-list">
          {tracks.map((track, index) => (
            <li className="track-row" key={getTrackKey(track)}>
              <span className="track-index">{index + 1}</span>
              <div className="track-copy">
                <strong>{getTrackTitle(track)}</strong>
                <span>{getTrackSubtitle(track)}</span>
              </div>
              <span className="track-duration">{getTrackDuration(track)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
};

const TransferPanel = ({
  activeTab,
  items,
  onToggle,
  selectedIds,
  spotifyAuthenticated,
  tidalAuthenticated,
  onConnectSpotify,
  onConnectTidal,
  onTransfer,
  transferBusy,
  transferResult,
}) => {
  const selectedCount = selectedIds.length;
  const label =
    activeTab === "playlists"
      ? "playlists"
      : activeTab === "albums"
        ? "albums"
        : "artists";

  return (
    <div className="transfer-layout">
      <section className="transfer-panel">
        <div className="transfer-header">
          <div>
            <p className="detail-kicker">TRASBASE SPOTIFY - TIDAL</p>
            <h2>Transfer {label}</h2>
            <p className="detail-subtitle">
              Select the Spotify items you want to move and send them to TIDAL.
            </p>
          </div>
        </div>
        <div className="transfer-status-grid">
          <div className="service-card">
            <span className="service-label">Spotify</span>
            <strong>{spotifyAuthenticated ? "Connected" : "Not connected"}</strong>
            {!spotifyAuthenticated ? (
              <button className="secondary-button" onClick={onConnectSpotify} type="button">
                Connect Spotify
              </button>
            ) : null}
          </div>
          <div className="service-card">
            <span className="service-label">TIDAL</span>
            <strong>{tidalAuthenticated ? "Connected" : "Not connected"}</strong>
            {!tidalAuthenticated ? (
              <button className="secondary-button" onClick={onConnectTidal} type="button">
                Connect TIDAL
              </button>
            ) : null}
          </div>
        </div>
        <div className="transfer-actions">
          <p className="status-line">{selectedCount} selected</p>
          <button
            className="primary-button"
            disabled={selectedCount === 0 || !spotifyAuthenticated || !tidalAuthenticated || transferBusy}
            onClick={onTransfer}
            type="button"
          >
            {transferBusy ? "Transferring..." : "TRANSFER"}
          </button>
        </div>
        {transferResult ? (
          <div className="transfer-result">
            <strong>Last transfer</strong>
            <p>{transferResult}</p>
          </div>
        ) : null}
      </section>
      <SelectableGrid
        emptyLabel={`No ${label} available for transfer.`}
        items={items}
        onToggle={onToggle}
        selectedIds={selectedIds}
      />
    </div>
  );
};

const App = () => {
  const [workspace, setWorkspace] = useState("browse");
  const [activeTab, setActiveTab] = useState("playlists");
  const [spotifyAuthenticated, setSpotifyAuthenticated] = useState(false);
  const [tidalAuthenticated, setTidalAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [playlists, setPlaylists] = useState([]);
  const [albums, setAlbums] = useState([]);
  const [artists, setArtists] = useState([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState(null);
  const [selectedAlbum, setSelectedAlbum] = useState(null);
  const [selectedArtist, setSelectedArtist] = useState(null);
  const [playlistTracks, setPlaylistTracks] = useState([]);
  const [albumTracks, setAlbumTracks] = useState([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferResult, setTransferResult] = useState("");
  const [selectedTransferIds, setSelectedTransferIds] = useState({
    albums: [],
    artists: [],
    playlists: [],
  });

  const loadStatus = async () => {
    setLoading(true);
    setError("");

    try {
      const status = await fetchJson("/api/status");
      setSpotifyAuthenticated(status.spotifyAuthenticated);
      setTidalAuthenticated(status.tidalAuthenticated);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load status");
    } finally {
      setLoading(false);
    }
  };

  const loadCollection = async (collectionType) => {
    setLoading(true);
    setError("");

    try {
      const data = await fetchJson(`/api/spotify/${collectionType}`);

      if (collectionType === "playlists") {
        setPlaylists(data);
        setSelectedPlaylist(null);
        setPlaylistTracks([]);
      } else if (collectionType === "albums") {
        setAlbums(data);
        setSelectedAlbum(null);
        setAlbumTracks([]);
      } else {
        setArtists(data);
        setSelectedArtist(null);
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load collection");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  useEffect(() => {
    if (!spotifyAuthenticated) {
      return;
    }

    loadCollection(activeTab);
  }, [activeTab, spotifyAuthenticated]);

  const loadPlaylistTracks = async (playlist) => {
    setSelectedPlaylist(playlist);
    setDetailLoading(true);
    setError("");

    try {
      const data = await fetchJson(`/api/spotify/playlists/${playlist.id}/tracks`);
      setPlaylistTracks(data);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load playlist tracks");
      setPlaylistTracks([]);
    } finally {
      setDetailLoading(false);
    }
  };

  const loadAlbumTracks = async (albumItem) => {
    setSelectedAlbum(albumItem);
    setDetailLoading(true);
    setError("");

    try {
      const data = await fetchJson(`/api/spotify/albums/${albumItem.album.id}/tracks`);
      setAlbumTracks(data);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load album tracks");
      setAlbumTracks([]);
    } finally {
      setDetailLoading(false);
    }
  };

  const loadArtistDetail = (artist) => {
    setSelectedArtist(artist);
    setDetailLoading(false);
    setError("");
  };

  const handleConnectSpotify = () => {
    window.location.href = "/api/spotify/login";
  };

  const handleConnectTidal = () => {
    window.location.href = "/api/tidal/login";
  };

  const handleSpotifyLogout = async () => {
    await fetchJson("/api/spotify/logout", { method: "POST" });
    setSpotifyAuthenticated(false);
    setPlaylists([]);
    setAlbums([]);
    setArtists([]);
    setSelectedTransferIds({ albums: [], artists: [], playlists: [] });
  };

  const handleTidalLogout = async () => {
    await fetchJson("/api/tidal/logout", { method: "POST" });
    setTidalAuthenticated(false);
  };

  const toggleTransferSelection = (itemId) => {
    setSelectedTransferIds((current) => {
      const bucket = current[activeTab];
      const nextBucket = bucket.includes(itemId)
        ? bucket.filter((id) => id !== itemId)
        : [...bucket, itemId];

      return {
        ...current,
        [activeTab]: nextBucket,
      };
    });
  };

  const handleTransfer = async () => {
    setTransferBusy(true);
    setTransferResult("");
    setError("");

    try {
      const data = await fetchJson("/api/transfer", {
        body: JSON.stringify({
          itemIds: selectedTransferIds[activeTab],
          type: activeTab,
        }),
        headers: {
          "Content-Type": "application/json",
        },
        method: "POST",
      });

      if (activeTab === "playlists") {
        const transferredCount = data.result.length;
        const skippedTracks = data.result.reduce(
          (total, playlistResult) => total + playlistResult.skippedTracks.length,
          0,
        );
        setTransferResult(
          `${transferredCount} playlists transferred. ${skippedTracks} tracks could not be matched in TIDAL.`,
        );
      } else if (activeTab === "albums") {
        setTransferResult(
          `${data.result.transferredAlbumIds.length} albums transferred. ${data.result.skipped.length} albums could not be matched in TIDAL.`,
        );
      } else {
        setTransferResult(
          `${data.result.transferredArtistIds.length} artists transferred. ${data.result.skipped.length} artists could not be matched in TIDAL.`,
        );
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to transfer selection");
    } finally {
      setTransferBusy(false);
    }
  };

  const currentItems =
    activeTab === "playlists" ? playlists : activeTab === "albums" ? albums : artists;
  const currentSelection =
    workspace === "browse"
      ? activeTab === "playlists"
        ? selectedPlaylist
        : activeTab === "albums"
          ? selectedAlbum
          : selectedArtist
      : currentItems.find((item) => selectedTransferIds[activeTab].includes(getItemId(item))) ?? null;
  const currentTracks = activeTab === "playlists" ? playlistTracks : albumTracks;
  const backgroundImage = getSelectedBackgroundImage(currentSelection);
  const activeTransferIds = useMemo(() => selectedTransferIds[activeTab], [activeTab, selectedTransferIds]);

  return (
    <main className="app-shell">
      <div
        className={backgroundImage ? "background-art is-visible" : "background-art"}
        style={backgroundImage ? { backgroundImage: `url(${backgroundImage})` } : undefined}
      />
      <section className="hero-band">
        <div className="hero-copy">
          <p className="eyebrow">Spotify x TIDAL</p>
          <h1>{workspace === "browse" ? "Library Viewer" : "TRASBASE SPOTIFY - TIDAL"}</h1>
          <p className="hero-text">
            {workspace === "browse"
              ? "Browse playlists, saved albums and followed artists, then inspect their details."
              : "Select the Spotify playlists, albums or artists you want to transfer into TIDAL."}
          </p>
        </div>
        <div className="toolbar toolbar-stack">
          <div className="session-chip-row">
            <span className={spotifyAuthenticated ? "session-chip is-live" : "session-chip"}>
              Spotify {spotifyAuthenticated ? "connected" : "offline"}
            </span>
            <span className={tidalAuthenticated ? "session-chip is-live" : "session-chip"}>
              TIDAL {tidalAuthenticated ? "connected" : "offline"}
            </span>
          </div>
          <div className="toolbar-actions">
            {!spotifyAuthenticated ? (
              <button className="primary-button" onClick={handleConnectSpotify} type="button">
                Connect Spotify
              </button>
            ) : (
              <button className="secondary-button" onClick={handleSpotifyLogout} type="button">
                Disconnect Spotify
              </button>
            )}
            {!tidalAuthenticated ? (
              <button className="secondary-button" onClick={handleConnectTidal} type="button">
                Connect TIDAL
              </button>
            ) : (
              <button className="secondary-button" onClick={handleTidalLogout} type="button">
                Disconnect TIDAL
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="controls-band">
        <div className="workspace-tabs" role="tablist" aria-label="App workspace">
          {workspaceTabs.map((tab) => (
            <button
              aria-selected={workspace === tab.id}
              className={workspace === tab.id ? "workspace-tab is-active" : "workspace-tab"}
              key={tab.id}
              onClick={() => setWorkspace(tab.id)}
              role="tab"
              type="button"
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="segmented-control" role="tablist" aria-label="Spotify library sections">
          {collectionTabs.map((tab) => (
            <button
              aria-selected={activeTab === tab.id}
              className={activeTab === tab.id ? "segment is-active" : "segment"}
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              role="tab"
              type="button"
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      <section className="content-band">
        {loading ? <p className="empty-state">Loading...</p> : null}
        {!loading && error ? <p className="error-state">{error}</p> : null}
        {!loading && !error && !spotifyAuthenticated ? (
          <p className="empty-state">Connect Spotify to load playlists, albums and followed artists.</p>
        ) : null}
        {!loading && !error && spotifyAuthenticated && workspace === "browse" ? (
          <div className="content-layout">
            <LibraryGrid
              activeId={
                activeTab === "playlists"
                  ? selectedPlaylist?.id ?? null
                  : activeTab === "albums"
                    ? selectedAlbum?.album.id ?? null
                    : selectedArtist?.id ?? null
              }
              emptyLabel={
                activeTab === "playlists"
                  ? "No playlists found for this account."
                  : activeTab === "albums"
                    ? "No saved albums found for this account."
                    : "No followed artists found for this account."
              }
              items={currentItems}
              onSelect={
                activeTab === "playlists"
                  ? loadPlaylistTracks
                  : activeTab === "albums"
                    ? loadAlbumTracks
                    : loadArtistDetail
              }
            />
            {detailLoading && activeTab !== "artists" ? (
              <section className="detail-panel">
                <p className="empty-state">Loading tracks...</p>
              </section>
            ) : (
              <TrackPanel item={currentSelection} tracks={currentTracks} type={activeTab} />
            )}
          </div>
        ) : null}
        {!loading && !error && spotifyAuthenticated && workspace === "transfer" ? (
          <TransferPanel
            activeTab={activeTab}
            items={currentItems}
            onConnectSpotify={handleConnectSpotify}
            onConnectTidal={handleConnectTidal}
            onToggle={toggleTransferSelection}
            onTransfer={handleTransfer}
            selectedIds={activeTransferIds}
            spotifyAuthenticated={spotifyAuthenticated}
            tidalAuthenticated={tidalAuthenticated}
            transferBusy={transferBusy}
            transferResult={transferResult}
          />
        ) : null}
      </section>
    </main>
  );
};

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
