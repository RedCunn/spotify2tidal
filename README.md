# 🌠 Spotify2TIDAL 🌠 

Small local web app for browsing your Spotify library and transferring selected playlists, saved albums, and followed artists into TIDAL.

The app runs as a local Node.js server, uses Spotify and TIDAL OAuth, and keeps a local `.tmp/` JSON cache so transfer state can survive between sessions.

## 🛠️ Setup

### Prerequisites

- Node.js and npm. This project is currently configured with Node `^24.15.0`.
- A Spotify account.
- A TIDAL account.
- A Spotify developer app.
- A TIDAL developer app.

Install dependencies:

```bash
npm install
```

### 🎛️ Developer Dashboards

Create OAuth apps in both dashboards:

- Spotify Developer Dashboard: https://developer.spotify.com/dashboard
- Spotify Web API app docs: https://developer.spotify.com/documentation/web-api/concepts/apps
- TIDAL Developer Portal: https://developer.tidal.com/
- TIDAL app management docs: https://developer.tidal.com/documentation/api-sdk/api-sdk-manage-apps

Use local redirect URLs for both apps. For example:

```text
http://127.0.0.1:3000/callback
http://127.0.0.1:3000/tidal/callback
```

The server port is inferred from the redirect URI port.

### 🌿 Environment Variables

Create a `.env` file in the project root:

```env
SPOTIFY_CLIENT_ID=your_spotify_client_id
SPOTIFY_CLIENT_SECRET=your_spotify_client_secret
SPOTIFY_REDIRECT_URI=http://127.0.0.1:3000/callback

TIDAL_CLIENT_ID=your_tidal_client_id
TIDAL_CLIENT_SECRET=your_tidal_client_secret
TIDAL_REDIRECT_URI=http://127.0.0.1:3000/tidal/callback
TIDAL_COUNTRY_CODE=ES
```

Optional fallback:

```env
TIDAL_USER_ID=your_tidal_user_id
```

Spotify scopes used:

- `playlist-read-private`
- `user-library-read`
- `user-follow-read`

TIDAL scopes used:

- `collection.read`
- `collection.write`
- `playlists.write`
- `search.read`
- `user.read`

If scopes change, log out and log back into TIDAL/Spotify from the app so new tokens are issued.

### 🛻 Run the Server

```bash
npm start
```

This builds TypeScript and starts the local server:

```bash
npm run build && node dist/index.js
```

Open the URL matching your redirect URI host and port, for example:

```text
http://127.0.0.1:3000
```

Useful checks:

```bash
npm run check
npm run build
```

## 🌈 Application Overview

### 🔗 Connect to Spotify && Tidal

First things first, if you want to see anything, you'll need to click on connect to Spotify and TIDAL. Then you should see right away the Playlists retrieved from Spotify on Browse mode. 

Spotify2TIDAL has two main modes:

- **Browse**: inspect your Spotify playlists, albums, and followed artists.
- **Transfer / TRASBASE**: select Spotify items and transfer them to TIDAL.

Authentication is handled in the browser through local OAuth redirects. The app keeps short-lived in-memory sessions while the server is running.

The app also writes local transfer cache files under `.tmp/`:

```text
.tmp/playlists.json
.tmp/albums.json
.tmp/artists.json
```

These files store Spotify items plus a `transferred` flag. They are ignored by Git and are used to avoid expensive TIDAL lookups when filtering items that still need to be transferred.

## 🎣 Browse Mode

Browse mode loads and displays:

- Spotify playlists.
- Spotify saved albums.
- Spotify followed artists.

On startup:

- If `.tmp/` collections do not exist, the app loads all three collections from Spotify and creates the JSON cache files.
- If `.tmp/` collections already exist, the app asks whether to continue with the cached collections or reload from Spotify.

This protects transfer state between sessions. Choosing **Continue** preserves existing `transferred` flags. Choosing **Reload from Spotify** refreshes the Spotify item data while keeping known transfer flags for matching item IDs.

Browse mode also lets you inspect:

- Playlist tracks.
- Album tracks.
- Artist metadata such as followers, popularity, and genres.

## ⛵ Transfer Mode: TRASBASE

Transfer mode lets you select items from the active tab:

- Playlists
- Albums
- Artists

Then it transfers them to TIDAL:

- Playlists are created in TIDAL and matching tracks are added.
- Albums are matched in TIDAL search and saved to your TIDAL collection.
- Artists are matched in TIDAL search and saved to your TIDAL collection.

The transfer UI includes:

- Selection grid.
- Start transfer button.
- Stop transfer button while a job is running.
- Progress bar while the job is active.
- Transfer history panels after jobs finish.

If every item matches, the history panel is green. If anything cannot be matched in TIDAL, the history panel turns orange and lists the unmatched items as:

```text
name - artist or creator
```

The history panels can be dismissed with the `x` button.

### ⛓️‍💥 Not in TIDAL Filter

Transfer mode includes:

- `All`
- `Not in TIDAL`

`Not in TIDAL` uses the local `.tmp/` cache and shows items where `transferred` is still `false`. It does not query TIDAL for every item, which avoids TIDAL rate-limit pain during normal use.

When a transfer succeeds, the app marks successfully transferred Spotify item IDs as `transferred: true` in the corresponding `.tmp/*.json` file.

Important: this local state only knows about transfers performed through this app, or items manually edited in `.tmp/`. Items already present in TIDAL before using this app may still appear as not transferred until you transfer them through the app or update the cache.
