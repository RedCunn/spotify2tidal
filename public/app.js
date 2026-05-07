const { useEffect, useMemo, useRef, useState } = React;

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

const sleep = (delayMs) => new Promise((resolve) => window.setTimeout(resolve, delayMs));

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
  onStopTransfer,
  onShowAllTransferItems,
  onShowMissingTransferItems,
  transferProgress,
  transferBusy,
  transferResults,
  onDismissTransferResult,
  transferFilterLoading,
  transferFilterMode,
  totalItemCount,
}) => {
  const selectedCount = selectedIds.length;
  const hasPreviousTransfers = transferResults.length > 0;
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
          <div>
            <p className="status-line">
              {selectedCount} selected · {items.length} of {totalItemCount} shown
            </p>
            <div className="filter-buttons" aria-label="Transfer filters">
              <button
                className={transferFilterMode === "all" ? "filter-button is-active" : "filter-button"}
                disabled={transferBusy || transferFilterLoading}
                onClick={onShowAllTransferItems}
                type="button"
              >
                All
              </button>
              <button
                className={transferFilterMode === "missing" ? "filter-button is-active" : "filter-button"}
                disabled={!spotifyAuthenticated || !tidalAuthenticated || transferBusy || transferFilterLoading}
                onClick={onShowMissingTransferItems}
                type="button"
              >
                {transferFilterLoading ? "Checking..." : "Not in TIDAL"}
              </button>
            </div>
          </div>
          <div className="transfer-action-buttons">
            <button
              className="primary-button"
              disabled={selectedCount === 0 || !spotifyAuthenticated || !tidalAuthenticated || transferBusy}
              onClick={onTransfer}
              type="button"
            >
              {transferBusy ? "Transferring..." : hasPreviousTransfers ? "TRANSFER MORE" : "TRANSFER"}
            </button>
            {transferBusy ? (
              <button className="secondary-button" onClick={onStopTransfer} type="button">
                STOP
              </button>
            ) : null}
          </div>
        </div>
        {transferBusy || transferProgress.totalSteps > 0 ? (
          <div className="progress-panel">
            <div className="progress-meta">
              <strong>{transferProgress.percent}%</strong>
              <span>
                {transferProgress.completedSteps} / {transferProgress.totalSteps || 0} steps
              </span>
            </div>
            <div aria-hidden="true" className="progress-bar">
              <div
                className="progress-bar-fill"
                style={{ width: `${Math.max(0, Math.min(100, transferProgress.percent))}%` }}
              />
            </div>
            <p className="progress-detail">{transferProgress.detail || "Preparing transfer..."}</p>
          </div>
        ) : null}
        {transferResults.length > 0 ? (
          <div className="transfer-results" aria-label="Transfer history">
            {transferResults.map((result) => (
              <div className={result.level === "warning" ? "transfer-result is-warning" : "transfer-result"} key={result.id}>
                <div className="transfer-result-header">
                  <strong>Last transfer</strong>
                  <button
                    aria-label="Dismiss transfer result"
                    className="icon-button transfer-result-close"
                    onClick={() => onDismissTransferResult(result.id)}
                    type="button"
                  >
                    x
                  </button>
                </div>
                <p>{result.message}</p>
                {result.unmatchedItems?.length > 0 ? (
                  <ul className="transfer-unmatched-list">
                    {result.unmatchedItems.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ))}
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
  const [cachePrompt, setCachePrompt] = useState(null);
  const [collectionsReady, setCollectionsReady] = useState(false);
  const [selectedPlaylist, setSelectedPlaylist] = useState(null);
  const [selectedAlbum, setSelectedAlbum] = useState(null);
  const [selectedArtist, setSelectedArtist] = useState(null);
  const [playlistTracks, setPlaylistTracks] = useState([]);
  const [albumTracks, setAlbumTracks] = useState([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferFilterLoading, setTransferFilterLoading] = useState(false);
  const [transferFilterMode, setTransferFilterMode] = useState("all");
  const [missingTransferItems, setMissingTransferItems] = useState({
    albums: null,
    artists: null,
    playlists: null,
  });
  const [transferResults, setTransferResults] = useState([]);
  const [currentTransferJobId, setCurrentTransferJobId] = useState(null);
  const [transferProgress, setTransferProgress] = useState({
    completedSteps: 0,
    detail: "",
    logs: [],
    percent: 0,
    totalSteps: 0,
  });
  const [selectedTransferIds, setSelectedTransferIds] = useState({
    albums: [],
    artists: [],
    playlists: [],
  });
  const loggedTransferEntriesRef = useRef(0);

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

  const applyCollections = (collections) => {
    setPlaylists(collections.playlists ?? []);
    setAlbums(collections.albums ?? []);
    setArtists(collections.artists ?? []);
    setSelectedPlaylist(null);
    setSelectedAlbum(null);
    setSelectedArtist(null);
    setPlaylistTracks([]);
    setAlbumTracks([]);
    setMissingTransferItems({ albums: null, artists: null, playlists: null });
    setCollectionsReady(true);
  };

  const initializeCollections = async () => {
    if (!spotifyAuthenticated) {
      setCollectionsReady(false);
      return;
    }

    setLoading(true);
    setError("");

    try {
      const cacheStatus = await fetchJson("/api/cache/status");

      if (cacheStatus.collectionsExist) {
        setCachePrompt(cacheStatus);
        setCollectionsReady(false);
        return;
      }

      const collections = await fetchJson("/api/cache/refresh", { method: "POST" });
      applyCollections(collections);
      setCachePrompt(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to initialize collections");
    } finally {
      setLoading(false);
    }
  };

  const loadCachedCollections = async () => {
    setLoading(true);
    setError("");

    try {
      const collections = await fetchJson("/api/cache/load");
      applyCollections(collections);
      setCachePrompt(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load cached collections");
    } finally {
      setLoading(false);
    }
  };

  const refreshCachedCollections = async () => {
    setLoading(true);
    setError("");

    try {
      const collections = await fetchJson("/api/cache/refresh", { method: "POST" });
      applyCollections(collections);
      setCachePrompt(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to reload Spotify collections");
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

      setMissingTransferItems((current) => ({
        ...current,
        [collectionType]: null,
      }));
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
    initializeCollections();
  }, [spotifyAuthenticated]);

  useEffect(() => {
    setTransferFilterMode("all");
  }, [activeTab]);

  useEffect(() => {
    const nextLogs = transferProgress.logs.slice(loggedTransferEntriesRef.current);

    nextLogs.forEach((entry) => {
      console.log("[TIDAL transfer]", entry.message, {
        detail: entry.detail,
        payload: entry.payload,
        timestamp: entry.timestamp,
      });
    });

    loggedTransferEntriesRef.current = transferProgress.logs.length;
  }, [transferProgress]);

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
    setCachePrompt(null);
    setCollectionsReady(false);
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

  const applyVisibleSelectionLimit = (visibleItems) => {
    const visibleIds = new Set(visibleItems.map(getItemId));
    setSelectedTransferIds((current) => ({
      ...current,
      [activeTab]: current[activeTab].filter((itemId) => visibleIds.has(itemId)),
    }));
  };

  const handleShowAllTransferItems = () => {
    setTransferFilterMode("all");
  };

  const handleShowMissingTransferItems = async () => {
    setTransferFilterLoading(true);
    setError("");

    try {
      const missingItems =
        missingTransferItems[activeTab] ??
        (await fetchJson(`/api/transfer/missing?type=${encodeURIComponent(activeTab)}`));

      setMissingTransferItems((current) => ({
        ...current,
        [activeTab]: missingItems,
      }));
      setTransferFilterMode("missing");
      applyVisibleSelectionLimit(missingItems);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to filter TIDAL items");
    } finally {
      setTransferFilterLoading(false);
    }
  };

  const resetTransferProgress = () => {
    setTransferProgress({
      completedSteps: 0,
      detail: "",
      logs: [],
      percent: 0,
      totalSteps: 0,
    });
  };

  const addTransferResult = ({ level = "success", message, unmatchedItems = [] }) => {
    setTransferResults((current) => [
      {
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        level,
        message,
        unmatchedItems,
      },
      ...current,
    ]);
  };

  const dismissTransferResult = (resultId) => {
    setTransferResults((current) => current.filter((result) => result.id !== resultId));
  };

  const handleTransfer = async () => {
    setTransferBusy(true);
    setError("");
    loggedTransferEntriesRef.current = 0;
    setTransferProgress({
      completedSteps: 0,
      detail: "Queued",
      logs: [],
      percent: 0,
      totalSteps: 0,
    });

    try {
      const startResponse = await fetchJson("/api/transfer", {
        body: JSON.stringify({
          itemIds: selectedTransferIds[activeTab],
          type: activeTab,
        }),
        headers: {
          "Content-Type": "application/json",
        },
        method: "POST",
      });
      setCurrentTransferJobId(startResponse.jobId);
      let jobSnapshot = null;

      while (true) {
        jobSnapshot = await fetchJson(`/api/transfer/${startResponse.jobId}`);
        setTransferProgress({
          completedSteps: jobSnapshot.progress.completedSteps,
          detail: jobSnapshot.progress.detail,
          logs: jobSnapshot.logs,
          percent: jobSnapshot.progress.percent,
          totalSteps: jobSnapshot.progress.totalSteps,
        });

        if (
          jobSnapshot.status === "completed" ||
          jobSnapshot.status === "failed" ||
          jobSnapshot.status === "cancelled"
        ) {
          break;
        }

        await sleep(700);
      }

      if (jobSnapshot.status === "cancelled") {
        addTransferResult({ message: "Transfer stopped.", level: "warning" });
        resetTransferProgress();
        return;
      }

      if (jobSnapshot.status === "failed") {
        throw new Error(jobSnapshot.error || "Unable to transfer selection");
      }

      if (activeTab === "playlists") {
        const transferredCount = jobSnapshot.result.length;
        const unmatchedItems = jobSnapshot.result.flatMap((playlistResult) =>
          playlistResult.skippedTracks.map((track) => `${track.name} - ${track.artistNames.join(", ") || playlistResult.spotifyPlaylist.owner.display_name || "Unknown creator"}`),
        );
        addTransferResult({
          level: unmatchedItems.length > 0 ? "warning" : "success",
          message: `${transferredCount} playlists transferred. ${unmatchedItems.length} tracks could not be matched in TIDAL.`,
          unmatchedItems,
        });
      } else if (activeTab === "albums") {
        const unmatchedItems = jobSnapshot.result.skipped.map((album) => `${album.name} - ${album.artistNames.join(", ") || "Unknown artist"}`);
        addTransferResult({
          level: unmatchedItems.length > 0 ? "warning" : "success",
          message: `${jobSnapshot.result.transferredAlbumIds.length} albums transferred. ${jobSnapshot.result.skipped.length} albums could not be matched in TIDAL.`,
          unmatchedItems,
        });
      } else {
        const unmatchedItems = jobSnapshot.result.skipped.map((artist) => `${artist.name} - Artist`);
        addTransferResult({
          level: unmatchedItems.length > 0 ? "warning" : "success",
          message: `${jobSnapshot.result.transferredArtistIds.length} artists transferred. ${jobSnapshot.result.skipped.length} artists could not be matched in TIDAL.`,
          unmatchedItems,
        });
      }

      setMissingTransferItems((current) => ({
        ...current,
        [activeTab]: null,
      }));
      setTransferFilterMode("all");
      resetTransferProgress();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to transfer selection");
    } finally {
      setCurrentTransferJobId(null);
      setTransferBusy(false);
    }
  };

  const handleStopTransfer = async () => {
    if (!currentTransferJobId) {
      return;
    }

    try {
      await fetchJson(`/api/transfer/${currentTransferJobId}/cancel`, { method: "POST" });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to stop transfer");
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
  const transferItems =
    transferFilterMode === "missing" && missingTransferItems[activeTab] !== null
      ? missingTransferItems[activeTab]
      : currentItems;
  const visibleTransferIds = useMemo(() => new Set(transferItems.map(getItemId)), [transferItems]);
  const visibleActiveTransferIds = activeTransferIds.filter((itemId) => visibleTransferIds.has(itemId));
  const cacheSummary = cachePrompt
    ? `${cachePrompt.collections.playlists.count} playlists, ${cachePrompt.collections.albums.count} albums, ${cachePrompt.collections.artists.count} artists`
    : "";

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
        {!loading && !error && spotifyAuthenticated && workspace === "browse" && cachePrompt ? (
          <section className="cache-panel">
            <div>
              <p className="detail-kicker">Saved collections found</p>
              <h2>Use local transfer collections?</h2>
              <p className="detail-subtitle">
                Found {cacheSummary} in .tmp. Continue with them to preserve transfer state, or reload from Spotify.
              </p>
            </div>
            <div className="cache-actions">
              <button className="primary-button" onClick={loadCachedCollections} type="button">
                Continue
              </button>
              <button className="secondary-button" onClick={refreshCachedCollections} type="button">
                Reload from Spotify
              </button>
            </div>
          </section>
        ) : null}
        {!loading && !error && spotifyAuthenticated && workspace === "browse" && collectionsReady ? (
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
        {!loading && !error && spotifyAuthenticated && workspace === "transfer" && collectionsReady ? (
          <TransferPanel
            activeTab={activeTab}
            items={transferItems}
            onConnectSpotify={handleConnectSpotify}
            onConnectTidal={handleConnectTidal}
            onDismissTransferResult={dismissTransferResult}
            onShowAllTransferItems={handleShowAllTransferItems}
            onShowMissingTransferItems={handleShowMissingTransferItems}
            onStopTransfer={handleStopTransfer}
            onToggle={toggleTransferSelection}
            onTransfer={handleTransfer}
            selectedIds={visibleActiveTransferIds}
            spotifyAuthenticated={spotifyAuthenticated}
            tidalAuthenticated={tidalAuthenticated}
            totalItemCount={currentItems.length}
            transferFilterLoading={transferFilterLoading}
            transferFilterMode={transferFilterMode}
            transferProgress={transferProgress}
            transferBusy={transferBusy}
            transferResults={transferResults}
          />
        ) : null}
      </section>
    </main>
  );
};

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
