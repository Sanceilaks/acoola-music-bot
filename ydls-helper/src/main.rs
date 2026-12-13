//! YDLS yt-dlp wrapper. Build and Compose are in `README.md`.
//!
//! YDLS stops a request with SIGKILL. A separate supervisor owns the request
//! lock and gives yt-dlp two seconds to exit after SIGINT before killing it.

mod cookies;
mod request;
mod supervisor;
mod yt_dlp;

use std::env;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use request::RequestDir;
use yt_dlp::{AttemptOptions, PlayerClient};

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.first().is_some_and(|arg| arg == "--ydls-supervise") {
        std::process::exit(supervisor::supervise(&args[1..]));
    }

    let code = run(&args).unwrap_or_else(|error| {
        let _ = writeln!(io::stderr(), "ydls-wrapper: {error}");
        1
    });
    std::process::exit(code);
}

fn run(args: &[String]) -> io::Result<i32> {
    unsafe {
        umask(0o077);
    }

    let real = env::var("YDLS_REAL_BIN").unwrap_or_else(|_| "/usr/local/bin/yt-dlp".into());
    let jar_dir = PathBuf::from(env::var("YDLS_JAR_DIR").unwrap_or_else(|_| "/cookies".into()));
    let request = RequestDir::create(Path::new("/tmp"), &jar_dir)?;
    let input = Input::read(args, &request)?;
    let jar = jar_dir.join("cookies.txt");
    let can_merge = prepare_cookie_snapshot(&jar, &request.cookie(), &request.snap());
    let (mut parent_end, supervisor_end) = request.open_fifo()?;
    let mut supervisor = request.spawn_supervisor(&jar, can_merge, supervisor_end)?;

    let youtube = is_youtube(&input.url, args);
    let force_mweb = youtube && force_youtube_auth();
    let cookie = request.cookie();
    let pidfile = request.pidfile();
    let mut attempt = yt_dlp::run(AttemptOptions {
        real: &real,
        player_client: if force_mweb {
            PlayerClient::Mweb
        } else {
            PlayerClient::VisionOs
        },
        cookies: (!youtube || force_mweb).then_some(cookie.as_path()),
        args,
        stdin_path: input.path.as_deref(),
        pidfile: &pidfile,
    })?;

    if youtube && !force_mweb && attempt.retry_with_cookies() {
        attempt = yt_dlp::run(AttemptOptions {
            real: &real,
            player_client: PlayerClient::Mweb,
            cookies: Some(cookie.as_path()),
            args,
            stdin_path: input.path.as_deref(),
            pidfile: &pidfile,
        })?;
    }

    attempt.report_errors();
    if can_merge {
        cookies::merge_if_valid(&request.snap(), &cookie, &jar);
    }

    let _ = parent_end.write_all(b"done\n");
    drop(parent_end);
    let _ = supervisor.wait();
    Ok(attempt.code)
}

struct Input {
    url: String,
    path: Option<PathBuf>,
}

impl Input {
    fn read(args: &[String], request: &RequestDir) -> io::Result<Self> {
        if !batch_on_stdin(args) {
            return Ok(Self {
                url: String::new(),
                path: None,
            });
        }

        let mut url = String::new();
        io::stdin().read_line(&mut url)?;
        if url.ends_with('\n') {
            url.pop();
            if url.ends_with('\r') {
                url.pop();
            }
        }
        let path = request.stdin_file();
        fs::write(&path, format!("{url}\n"))?;

        Ok(Self {
            url,
            path: Some(path),
        })
    }
}

fn force_youtube_auth() -> bool {
    matches!(
        env::var("YDLS_YOUTUBE_AUTH").as_deref(),
        Ok("mweb") | Ok("always")
    )
}

fn prepare_cookie_snapshot(jar: &Path, cookie: &Path, snap: &Path) -> bool {
    if jar.is_file() && fs::copy(jar, cookie).is_ok() && fs::copy(jar, snap).is_ok() {
        return true;
    }

    let _ = File::create(cookie);
    let _ = File::create(snap);
    false
}

fn batch_on_stdin(args: &[String]) -> bool {
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        if arg == "--batch-file=-"
            || (arg == "--batch-file" && args.next().is_some_and(|value| value == "-"))
        {
            return true;
        }
    }
    false
}

fn is_youtube(url: &str, args: &[String]) -> bool {
    if looks_like_youtube(url) {
        return true;
    }

    let mut previous = "";
    for arg in args {
        if looks_like_youtube(arg) {
            return true;
        }
        if previous == "--load-info"
            && let Ok(text) = fs::read_to_string(arg)
            && (text.contains("\"webpage_url_domain\": \"youtube.com\"")
                || text.contains("\"webpage_url_domain\": \"youtu.be\"")
                || text.contains("\"extractor\": \"youtube\""))
        {
            return true;
        }
        previous = if arg == "--load-info" {
            "--load-info"
        } else {
            ""
        };
    }
    false
}

fn looks_like_youtube(text: &str) -> bool {
    text.contains("youtube.com")
        || text.contains("youtu.be")
        || text.contains("youtube-nocookie.com")
}

unsafe extern "C" {
    fn umask(mask: u32) -> u32;
}

#[cfg(test)]
mod tests {
    use super::{batch_on_stdin, force_youtube_auth, is_youtube};
    use std::env;

    fn args(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| (*value).to_string()).collect()
    }

    #[test]
    fn batch_dash_is_stdin() {
        assert!(batch_on_stdin(&args(&["--batch-file", "-"])));
        assert!(batch_on_stdin(&args(&["--batch-file=-"])));
        assert!(!batch_on_stdin(&args(&["--batch-file", "urls.txt"])));
        assert!(!batch_on_stdin(&args(&[
            "--batch-file",
            "--batch-file",
            "-"
        ])));
    }

    #[test]
    fn load_info_youtube_domain_counts() {
        let path = env::temp_dir().join(format!("ydls-info-test-{}", std::process::id()));
        fs_write(&path);
        let owned = args(&["--load-info", path.to_str().unwrap()]);

        assert!(is_youtube("", &owned));
        assert!(!is_youtube("https://soundcloud.com/forss/flickermood", &[]));
        let _ = std::fs::remove_file(path);
    }

    fn fs_write(path: &std::path::Path) {
        std::fs::write(path, r#"{"webpage_url_domain": "youtube.com"}"#).unwrap();
    }

    #[test]
    fn mweb_env_forces_authenticated_extraction() {
        // Isolated from other tests: the variable is process-global.
        let previous = env::var("YDLS_YOUTUBE_AUTH").ok();
        unsafe {
            env::set_var("YDLS_YOUTUBE_AUTH", "mweb");
        }
        assert!(force_youtube_auth());
        unsafe {
            env::set_var("YDLS_YOUTUBE_AUTH", "auto");
        }
        assert!(!force_youtube_auth());

        match previous {
            Some(value) => unsafe { env::set_var("YDLS_YOUTUBE_AUTH", value) },
            None => unsafe { env::remove_var("YDLS_YOUTUBE_AUTH") },
        }
    }
}
