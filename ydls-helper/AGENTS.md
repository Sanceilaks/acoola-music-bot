# AGENTS.md

Wrapper rules for `ydls-helper/`. Repository rules in the root `AGENTS.md` still apply.

Behavior, environment variables, and Compose are in `ydls-helper/README.md`. Do not copy them here, and do not name a deployment in either file.

- Follow Rust idioms, rustfmt, and Clippy. Do not add a crate unless the task needs it.
- Keep one shared Netscape jar. Lock it only while merging. After a disconnect, merge only if that yt-dlp session exits inside the two-second SIGINT window. Never log cookie or token values.
- YouTube starts anonymous (`visionos`, no cookies) unless `YDLS_YOUTUBE_AUTH=mweb`. SoundCloud uses the jar. Do not change that for an unrelated fix.
- `fake-yt-dlp` is the test double. Do not deploy it.
- From `ydls-helper/`: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, then `cargo build --release` for the host being shipped. Cross-link flags are in `.cargo/config.toml`. `cargo test` uses `fake-yt-dlp`. It is not live YouTube or SoundCloud playback.
