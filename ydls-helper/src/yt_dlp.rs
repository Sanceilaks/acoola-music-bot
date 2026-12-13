//! One yt-dlp attempt and its streamed output.

use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Command, ExitStatus, Stdio};
use std::thread;

use crate::supervisor;

pub(crate) enum PlayerClient {
    VisionOs,
    Mweb,
}

impl PlayerClient {
    fn as_arg(&self) -> &'static str {
        match self {
            Self::VisionOs => "visionos",
            Self::Mweb => "mweb",
        }
    }
}

pub(crate) struct AttemptOptions<'a> {
    pub real: &'a str,
    pub player_client: PlayerClient,
    pub cookies: Option<&'a Path>,
    pub args: &'a [String],
    pub stdin_path: Option<&'a Path>,
    pub pidfile: &'a Path,
}

pub(crate) struct Attempt {
    pub code: i32,
    pub stdout_bytes: u64,
    held_errors: Vec<String>,
}

impl Attempt {
    pub(crate) fn report_errors(&self) {
        if self.code == 0 {
            return;
        }

        let mut err = io::stderr().lock();
        for line in &self.held_errors {
            let _ = writeln!(err, "{line}");
        }
    }

    pub(crate) fn retry_with_cookies(&self) -> bool {
        self.code != 0 && self.code < 128 && self.stdout_bytes == 0
    }
}

pub(crate) fn run(options: AttemptOptions<'_>) -> io::Result<Attempt> {
    let mut command = Command::new(options.real);
    command
        .arg("--socket-timeout")
        .arg("30")
        .arg("--retries")
        .arg("5")
        .arg("--extractor-args")
        .arg("youtubepot-bgutilhttp:base_url=http://bgutil-provider:4416")
        .arg("--extractor-args")
        .arg(format!(
            "youtube:player_client={}",
            options.player_client.as_arg()
        ))
        .arg("--use-extractors")
        .arg("(?i).*(youtube|soundcloud).*");

    if let Some(path) = options.cookies {
        command.arg("--cookies").arg(path);
    }

    command
        .args(options.args)
        .arg("--downloader")
        .arg("https:native")
        .arg("--downloader")
        .arg("http:native")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if let Some(path) = options.stdin_path {
        command.stdin(Stdio::from(File::open(path)?));
    }

    unsafe {
        command.pre_exec(|| {
            if setsid() < 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }

    let mut child = command.spawn()?;
    let _ = fs::write(options.pidfile, format!("{}\n", child.id()));
    let child_stdout = child.stdout.take();
    let child_stderr = child.stderr.take();
    let stdout_thread = thread::spawn(move || copy_stdout(child_stdout));
    let stderr_thread = thread::spawn(move || forward_stderr(child_stderr));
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
    if let Some(signal) = status.signal() {
        return 128 + signal;
    }
    1
}

unsafe extern "C" {
    fn setsid() -> i32;
}
