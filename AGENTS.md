# AGENTS.md

Write code comments, commit messages, documentation, and generated files in English. Plugin UI and error strings stay Russian, matching the current copy, until a task asks to change that language.

## Toolchain

- Bun, ESM (`"type": "module"`), TypeScript. `tsconfig.json` is the type source of truth. There is no ESLint config and no lint script; do not add one unless asked.
- `bun install` installs npm dependencies. `@sharkord/*` is not published for this SDK. `bun test` does not import it. `bun run build` does; link the packages as described in `README.md` before building or typechecking.
- Do not add a dependency, runtime, or framework unless the task requires it. Do not introduce custom Python code.
- `build.ts` writes `src/client/assets/credit-assets.ts`, `src/server/intro-asset.ts`, and `src/server/logo-url.ts`. They are gitignored. Do not commit them.

## Architecture

- Implemented: a Sharkord plugin (`manifest.json`, SDK v2). Yandex is the only registered source. An unknown `https` URL is rejected. A `source` id on an action is not another provider.
- Constraint: provider and application logic stay in this plugin. A service implements `MusicSource` in `src/server/sources/` and joins the `sources` array. Playback keeps using `resolveMusic` and `openTrackAudio`.
- Constraint: `resolve` returns metadata only. `openAudio` supplies the playable URL when playback starts. Do not download audio during metadata retrieval.
- Implemented: `ydls-helper/` is a separate Rust binary, and the plugin does not call it. Constraint: do not point a source at a particular YDLS host or deployment.

## Playback

- Channels are isolated. Within one channel, queue and transport changes go through `withChannelLock`.
- Concurrent skips advance one queue slot per click, leave a track to start when one remains, and start a single stream.
- A superseded or cancelled start must not start a second stream.
- Pause and resume keep the current FFmpeg process. Seek restarts from the new position on the same RTP source port.
- Dropping prepared audio runs its `remove` cleanup. Do not leak owned temp files.
- Stop clears that channel's queue. Unload invalidates the playback session and kills channel processes.

## Network and credentials

- The Yandex OAuth token is one plugin secret. Send it only to `https://api.music.yandex.net`. Do not log it, echo it to the client, or enable the library's HTTP logging. Redact `OAuth …` in errors.
- Check audio URLs against the Yandex host allowlist (`https` only) before the request and again after a redirect. Do not send the token to the CDN.
- Verify a changing third-party API against its authoritative docs or the actual library source. Do not invent methods or options. For `ya-music-api-ts-lib`, that source is the installed `dist`; `tests/library-hosts.test.ts` covers the host and install scripts.
- Implemented: this plugin sets no proxy. Constraint: network configuration is per client, never process-wide.

## ydls-helper

Behavior, environment variables, and Compose are in `ydls-helper/README.md`. Do not copy them here, and do not name a deployment in either file.

- Follow Rust idioms, rustfmt, and Clippy. Do not add a crate unless the task needs it.
- Keep one shared Netscape jar. Lock it only while merging. After a disconnect, merge only if that yt-dlp session exits inside the two-second SIGINT window. Never log cookie or token values.
- YouTube starts anonymous (`visionos`, no cookies) unless `YDLS_YOUTUBE_AUTH=mweb`. SoundCloud uses the jar. Do not change that for an unrelated fix.
- `fake-yt-dlp` is the test double. Do not deploy it.
- From `ydls-helper/`: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, then `cargo build --release` for the host being shipped. Cross-link flags are in `.cargo/config.toml`.

## Scope

- Change only what the task requires. Do not refactor unrelated code, add a speculative abstraction, or keep a redundant compatibility layer.
- Remove a superseded implementation once its replacement is in place. Do not keep the old one beside it. Preserve credentials, cookies, and other user data.
- Do not deploy or edit other infrastructure unless the task says so. When it does, ship the validated build and delete the obsolete artifact. Replacing a bind-mounted wrapper must keep the same inode.

## Verification

- Plugin tests: `bun test`. They do not open Sharkord or stream audio.
- Plugin build: `bun run build`, after the `@sharkord/*` links in `README.md`.
- Typecheck after TypeScript changes: `bunx tsc --noEmit`, with those same links.
- `cargo test` uses `fake-yt-dlp`. It is not live YouTube or SoundCloud playback.
- Run the checks that cover the edit. Name any check you did not run, and do not report it as passed.

## Documentation

Update `README.md` or `ydls-helper/README.md` when public behavior, configuration, or the build changes. Keep hostnames, tokens, and accounts out of those files.
