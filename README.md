# Sharkord music bot

> [!WARNING]
> This project is slopware. No line of it, including this warning, was written by a person.

A Sharkord plugin that plays YouTube, Spotify metadata, and Yandex Music into a voice channel. Plugin SDK v2.

Yandex Music uses `ya-music-api-ts-lib` and the existing native download and decryption path. YouTube and YouTube Music metadata use `youtubei.js`. Spotify metadata uses `@spotify/web-api-ts-sdk` with client credentials. Audio for YouTube and Spotify is either local yt-dlp or a YDLS-compatible HTTP server. Yandex is never sent through yt-dlp or YDLS.

There is no separate music backend. Configuration lives in Sharkord plugin storage and is edited from the plugin's General, Sources, Proxies, and YDLS tabs.

## Providers

- **YouTube / YouTube Music.** Text search, video and song links, playlists, YouTube Music albums and playlists, and `youtu.be` links. Metadata does not request download formats.
- **Spotify.** Text search and track, album, and playlist URLs when the application can read them. Playback is not Spotify audio. It is off until an administrator turns on YouTube Music matching. That switch is not a compliant Spotify playback feature. Spotify's developer policy does not allow mixing Spotify content with another service's streams. Leave matching off unless you have authorization to do it.
- **Yandex Music.** Search, track, album, and playlist links. The OAuth token is sent only to `https://api.music.yandex.net`.

A text query uses the provider selected in the player. A recognized URL uses the provider that owns it. The choice is per viewer. There is no server-wide default provider.

## Administration

Open the plugin in server settings. The tabs are General, Sources, Proxies, and YDLS. They are visible to people who can manage plugins, and every change is checked again on the server with `MANAGE_PLUGINS`.

- **General.** Opus bitrate, default `128k`. Global proxy, default Direct.
- **Proxies.** Named HTTP and HTTPS proxies, including authenticated HTTPS CONNECT, plus SOCKS4, SOCKS4a, SOCKS5, and SOCKS5h. Provider and YDLS requests use HTTP and HTTPS through Bun's fetch. SOCKS is available only for local yt-dlp, which receives `--proxy`. A SOCKS proxy cannot be selected for metadata or YDLS, and an unsupported protocol is rejected instead of connecting directly. Passwords are write-only. A blank password field keeps the saved password. Clearing it is a separate checkbox. A proxy that is still referenced cannot be deleted.
- **YDLS.** Named YDLS-compatible servers. The base URL may include a path prefix. YDLS itself has no authentication. Each server can have several custom request headers when the deployment requires them. Header values are write-only. No hostname is built in.
- **Sources.** Enable a provider, pick its metadata proxy, and set credentials. YouTube needs no Google API key. Spotify needs a client ID and client secret. Yandex needs the OAuth token. YouTube and Spotify have a list of streaming entries (`yt-dlp` or `ydls`, plus a proxy, plus a YDLS server when the mode is `ydls`).

An empty streaming list is not implied. If the list has never been saved, YouTube and Spotify use one local yt-dlp entry with the inherited proxy. Saving a list replaces that default. The plugin does not add a silent extra direct candidate.

Streaming entries run at the same time. The first one that produces real audio wins, and the others are cancelled. A successful HTTP status or a spawned process is not enough. HTML, JSON, and empty bodies lose. Skip, stop, seek, and unload cancel the race. One track never opens two RTP streams.

Secrets are not returned to the client, written into player state, or logged. `ctx.storage` is server storage, not an encrypted vault. Ordinary users only learn which providers are available.

## Proxy inheritance

Metadata and provider API requests:

`provider proxy → global proxy → direct`

Local yt-dlp:

`streaming proxy → provider proxy → global proxy → direct`

Remote YDLS:

`streaming proxy → direct`

YDLS does not inherit the provider or global proxy. The value Direct always means direct, including for Yandex when the global proxy is something else. A missing proxy id is rejected.

Direct mode sets Bun's `proxy: false`, so environment proxies are not used. The proxy is applied per request. It is not a process-wide setting. Local yt-dlp gets the proxy on its own `--proxy` argument. Its environment does not inherit the process proxy variables. Remote YDLS uses the same HTTP transport as provider requests.

## Yandex token and hosts

The client is [`ya-music-api-ts-lib`](https://github.com/Stmol/yandex-music-api-ts-lib) 1.2.0.

- The only host in that library is `https://api.music.yandex.net`.
- The token is sent as `Authorization: OAuth …` and only to that host.
- HTTP logging is off.
- After `download-info`, track files must be `https` on `yandex.ru`, `yandex.com`, `yandex.net`, `yandex.kz`, `yandex.by`, `yandex.uz`, or `yandex.ua`, including subdomains. The token is not sent to the CDN.

Create a token with the public Yandex Music client (there is no separate client secret):

`https://oauth.yandex.ru/authorize?response_type=token&client_id=23cabbbdc6cd418abb4b39c32c41195d`

Paste the `access_token` value only. Without Yandex Plus the API often returns a 30 second preview. The player marks that preview.

`tests/library-hosts.test.ts` checks the installed package.

## Install

Build the plugin and put the `yandex-music-bot` directory in Sharkord's plugin directory, usually `~/.config/sharkord/plugins`. See [Data Dir](https://sharkord.com/docs/data-dir).

`SHARKORD_PLUGINS_PATH` in `.env` makes `bun run build` copy the build there.

On first launch the plugin downloads ffmpeg into its data directory (`plugin-data/yandex-music-bot/bin`) from [plugin-binaries](https://github.com/diogomartino/plugin-binaries/releases/latest). YouTube and Spotify local streaming also need `yt-dlp` on `PATH`. Remote streaming needs a YDLS-compatible server configured on the YDLS tab. The Rust helper in `ydls-helper/` is not called by the plugin.

## Player

The note button is in the top bar while you are in a voice channel.

YouTube, Spotify, and Yandex are tabs above the search field. YouTube is red (`#FF0033`), Spotify is green (`#1ED760`), and Yandex is yellow (`#FFDB4D`). The tab colors the search controls. The track that is actually playing colors the indicator and the progress bar. Switching tabs does not recolor the current track. A Spotify item that is played through YouTube Music stays green.

The first available provider is Yandex when Yandex is configured, otherwise the first provider that is available. A disabled or unconfigured provider does not accept a request.

Stop clears that channel's queue. Skip moves forward. Seek restarts ffmpeg on the same RTP port. Encrypted Yandex audio is written to a temp file before a seek. A pipe that cannot be reopened is not presented as seekable.

## Permissions

Player actions require `JOIN_VOICE_CHANNELS`. The server checks that on every call. Administration requires `MANAGE_PLUGINS` on the action and a second `userCan` check.

`/update-ffmpeg` requires `MANAGE_PLUGINS`.

## Localization

English catalog: `src/i18n/locales/en/plugin.json`. It is the source and the fallback. The other catalog is `src/i18n/locales/ru/plugin.json`. Player text follows the viewer's language. Shared playback state stores message keys, not translated sentences.

## Development

`@sharkord/*` is not published for this SDK. After `bun install`, link it from a Sharkord checkout:

```sh
mkdir -p node_modules/@sharkord
ln -sfn ../../../music-bot/.repos/plugin-builder node_modules/@sharkord/plugin-builder
ln -sfn ../../../music-bot/.repos/sharkord/packages/plugin-sdk node_modules/@sharkord/plugin-sdk
ln -sfn ../../../music-bot/.repos/sharkord/packages/shared node_modules/@sharkord/shared
ln -sfn ../../../music-bot/.repos/sharkord/packages/ui node_modules/@sharkord/ui
```

`bun test` covers routing, proxy inheritance, matching, the streaming race, and the Yandex host checks. It does not open Sharkord or play audio. `bunx tsc --noEmit` typechecks. `bun run build` builds the plugin.
