//! YDLS yt-dlp wrapper. Build and Compose are in `README.md`.
//!
//! YDLS stops a request with SIGKILL. The supervisor keeps the request
//! directory locked and, when that parent disappears, SIGINTs the yt-dlp
//! session, waits two seconds, then SIGKILLs it. The jar is merged only if
//! the session exited in time.
//!
//! YouTube uses anonymous visionos unless `YDLS_YOUTUBE_AUTH=mweb`. Cookies
//! on visionos return no media, so they are sent only on the mweb attempt.
//! SoundCloud gets the jar immediately. HTTPS and HTTP stay on yt-dlp's
//! native downloader. `ERROR:` lines are held until the attempt YDLS should see.

mod cookies;
mod supervisor;

use std::env;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::thread;

use supervisor::RequestDir;

struct Attempt {
    code: i32,
    stdout_bytes: u64,
    held_errors: Vec<String>,
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();

    if args.first().is_some_and(|arg| arg == "--ydls-supervise") {
        std::process::exit(supervisor::supervise(&args[1..]));
    }

    let code = run(&args).unwrap_or_else(|err| {
        let _ = writeln!(io::stderr(), "ydls-wrapper: {err}");
        1
    });
    std::process::exit(code);
}

fn run(ydl_args: &[String]) -> io::Result<i32> {
    unsafe {
        umask(0o077);
    }

    let real = env::var("YDLS_REAL_BIN").unwrap_or_else(|_| "/usr/local/bin/yt-dlp".to_string());
    let jar_dir =
        PathBuf::from(env::var("YDLS_JAR_DIR").unwrap_or_else(|_| "/cookies".to_string()));
    let request = RequestDir::create(Path::new("/tmp"), &jar_dir)?;
    let (url_line, stdin_path) = read_url_line(batch_on_stdin(ydl_args), &request)?;
    let jar = jar_dir.join("cookies.txt");
    let can_merge = copy_jar(&jar, &request.cookie(), &request.snap());
    let (mut parent_end, supervisor_end) = request.open_fifo()?;
    let mut supervisor =
        request.spawn_supervisor(&jar, can_merge, stdin_path.as_deref(), supervisor_end)?;
    let youtube = is_youtube(&url_line, ydl_args);
    let force_mweb = youtube && force_youtube_auth();
    let cookie = request.cookie();
    let mut attempt = run_attempt(
        &real,
        if force_mweb { "mweb" } else { "visionos" },
        if youtube && !force_mweb {
            None
        } else {
            Some(cookie.as_path())
        },
        ydl_args,
        stdin_path.as_deref(),
        &request.pidfile(),
    )?;

    if !force_mweb
        && youtube
        && attempt.code != 0
        && attempt.code < 128
        && attempt.stdout_bytes == 0
    {
        attempt = run_attempt(
            &real,
            "mweb",
            Some(cookie.as_path()),
            ydl_args,
            stdin_path.as_deref(),
            &request.pidfile(),
        )?;
    }

    if attempt.code != 0 {
        let mut err = io::stderr().lock();

        for line in &attempt.held_errors {
            let _ = writeln!(err, "{line}");
        }
    }

    if can_merge {
        cookies::merge_if_valid(&request.snap(), &request.cookie(), &jar);
    }

    let _ = parent_end.write_all(b"done\n");
    drop(parent_end);
    let _ = supervisor.wait();

    Ok(attempt.code)
}

fn force_youtube_auth() -> bool {
    matches!(
        env::var("YDLS_YOUTUBE_AUTH").as_deref(),
        Ok("mweb") | Ok("always")
    )
}

fn copy_jar(jar: &Path, cookie: &Path, snap: &Path) -> bool {
    if jar.is_file() && fs::copy(jar, cookie).is_ok() && fs::copy(jar, snap).is_ok() {
        return true;
    }

    let _ = File::create(cookie);
    let _ = File::create(snap);
    false
}

fn run_attempt(
    real: &str,
    player_client: &str,
    cookies: Option<&Path>,
    ydl_args: &[String],
    stdin_path: Option<&Path>,
    pidfile: &Path,
) -> io::Result<Attempt> {
    let mut cmd = Command::new(real);
    cmd.arg("--socket-timeout")
        .arg("30")
        .arg("--retries")
        .arg("5")
        .arg("--extractor-args")
        .arg("youtubepot-bgutilhttp:base_url=http://bgutil-provider:4416")
        .arg("--extractor-args")
        .arg(format!("youtube:player_client={player_client}"))
        .arg("--use-extractors")
        .arg("(?i).*(youtube|soundcloud).*");

    if let Some(path) = cookies {
        cmd.arg("--cookies").arg(path);
    }

    cmd.args(ydl_args)
        .arg("--downloader")
        .arg("https:native")
        .arg("--downloader")
        .arg("http:native")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if let Some(path) = stdin_path {
        cmd.stdin(Stdio::from(File::open(path)?));
    }

    unsafe {
        cmd.pre_exec(|| {
            if setsid() < 0 {
                return Err(io::Error::last_os_error());
            }

            Ok(())
        });
    }

    let mut child = cmd.spawn()?;
    let _ = fs::write(pidfile, format!("{}\n", child.id()));
    let child_out = child.stdout.take();
    let child_err = child.stderr.take();
    let stdout_thread = thread::spawn(move || copy_stdout(child_out));
    let stderr_thread = thread::spawn(move || forward_stderr(child_err));
    let status = child.wait()?;
    let stdout_bytes = stdout_thread.join().unwrap_or(0);
    let held_errors = stderr_thread.join().unwrap_or_default();
    supervisor::reap_group(child.id());

    Ok(Attempt {
        code: exit_code(&status),
        stdout_bytes,
        held_errors,
    })
}

fn copy_stdout(child_out: Option<impl Read>) -> u64 {
    let Some(mut input) = child_out else {
        return 0;
    };
    let mut output = io::stdout();
    let mut buf = [0u8; 65536];
    let mut total = 0u64;

    loop {
        match input.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                total += n as u64;

                if output.write_all(&buf[..n]).is_err() || output.flush().is_err() {
                    break;
                }
            }
            Err(_) => break,
        }
    }

    let _ = output.flush();
    total
}

fn forward_stderr(child_err: Option<impl Read>) -> Vec<String> {
    let Some(input) = child_err else {
        return Vec::new();
    };
    let mut held = Vec::new();
    let mut err = io::stderr();

    for line in BufReader::new(input).lines() {
        let Ok(line) = line else {
            break;
        };

        if line.starts_with("ERROR:") {
            held.push(line);
        } else if writeln!(err, "{line}").is_err() {
            break;
        }
    }

    held
}

fn exit_code(status: &ExitStatus) -> i32 {
    use std::os::unix::process::ExitStatusExt;

    if let Some(code) = status.code() {
        return code;
    }

    if let Some(sig) = status.signal() {
        return 128 + sig;
    }

    1
}

fn batch_on_stdin(args: &[String]) -> bool {
    let mut previous = "";

    for arg in args {
        if previous == "--batch-file" {
            if arg == "-" {
                return true;
            }

            previous = "";
            continue;
        }

        if arg == "--batch-file=-" {
            return true;
        }

        previous = if arg == "--batch-file" {
            "--batch-file"
        } else {
            ""
        };
    }

    false
}

fn is_youtube(url_line: &str, args: &[String]) -> bool {
    if looks_like_youtube(url_line) {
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

fn read_url_line(batch: bool, request: &RequestDir) -> io::Result<(String, Option<PathBuf>)> {
    if !batch {
        return Ok((String::new(), None));
    }

    let mut line = String::new();
    let _ = io::stdin().read_line(&mut line);

    if line.ends_with('\n') {
        line.pop();

        if line.ends_with('\r') {
            line.pop();
        }
    }

    let path = request.stdin_file();
    fs::write(&path, format!("{line}\n"))?;

    Ok((line, Some(path)))
}

unsafe extern "C" {
    fn umask(mask: u32) -> u32;
    fn setsid() -> i32;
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
