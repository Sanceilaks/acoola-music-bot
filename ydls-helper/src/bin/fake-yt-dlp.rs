//! Test double for yt-dlp. The wrapper tests point YDLS_REAL_BIN here.
//! This is not the binary that gets deployed.

use std::env;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

const SIGINT: i32 = 2;
const SIG_IGN: usize = 1;

static INTERRUPTED: AtomicBool = AtomicBool::new(false);

unsafe extern "C" {
    fn signal(sig: i32, handler: usize) -> usize;
}

extern "C" fn on_sigint(_sig: i32) {
    INTERRUPTED.store(true, Ordering::SeqCst);
}

fn main() {
    let mut cookies = None;
    let args: Vec<String> = env::args().skip(1).collect();
    remember_cookies(&args, &mut cookies);

    if record_args(&args).is_err() {
        process_exit(9);
    }

    let mode = env::var("YDLS_FAKE").unwrap_or_default();
    let code = match mode.as_str() {
        "exit" => env_code(),
        "add" => add(cookies.as_deref()),
        "drop-old" => drop_old(cookies.as_deref()),
        "bad" => bad(cookies.as_deref()),
        "hold" => hold(cookies.as_deref()),
        "stubborn" => stubborn(cookies.as_deref()),
        "fail-once" => fail_counted(false),
        "fail-always" => fail_counted(true),
        _ => 9,
    };
    process_exit(code);
}

fn process_exit(code: i32) -> ! {
    std::process::exit(code);
}

fn remember_cookies(args: &[String], cookies: &mut Option<PathBuf>) {
    let mut previous = "";

    for arg in args {
        if previous == "--cookies" {
            *cookies = Some(PathBuf::from(arg));
        }

        previous = arg;
    }
}

fn record_args(args: &[String]) -> io::Result<()> {
    let path = env::var("YDLS_ARGS").map_err(io::Error::other)?;
    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    writeln!(file, "---")?;

    for arg in args {
        writeln!(file, "{arg}")?;
    }

    Ok(())
}

fn env_code() -> i32 {
    env::var("YDLS_FAKE_CODE")
        .ok()
        .and_then(|text| text.parse().ok())
        .unwrap_or(0)
}

fn add(cookies: Option<&Path>) -> i32 {
    let Ok(name) = env::var("YDLS_COOKIE_NAME") else {
        return 9;
    };
    let Some(path) = cookies else {
        return 0;
    };
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .unwrap();
    writeln!(file, "{name}.example\tTRUE\t/\tTRUE\t0\t{name}\tv").unwrap();
    0
}

fn drop_old(cookies: Option<&Path>) -> i32 {
    let Some(path) = cookies else {
        return 0;
    };

    fs::write(
        path,
        "# Netscape HTTP Cookie File\nnew.example\tTRUE\t/\tTRUE\t0\tonly_new\tv\n",
    )
    .unwrap();
    0
}

fn bad(cookies: Option<&Path>) -> i32 {
    let Some(path) = cookies else {
        return 0;
    };

    fs::write(path, "nope").unwrap();
    0
}

fn hold(cookies: Option<&Path>) -> i32 {
    unsafe {
        signal(SIGINT, on_sigint as *const () as usize);
    }

    let deadline = Instant::now() + Duration::from_secs(60);

    while Instant::now() < deadline {
        if INTERRUPTED.load(Ordering::SeqCst) {
            write_held(cookies);
            return 0;
        }

        thread::sleep(Duration::from_millis(20));
    }

    0
}

fn write_held(cookies: Option<&Path>) {
    let Some(path) = cookies else {
        return;
    };
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .unwrap();
    writeln!(file, "held.example\tTRUE\t/\tTRUE\t0\theld\tv").unwrap();
}

fn stubborn(cookies: Option<&Path>) -> i32 {
    unsafe {
        signal(SIGINT, SIG_IGN);
    }

    if let Some(path) = cookies {
        fs::write(path, "nope").unwrap();
    }

    thread::sleep(Duration::from_secs(60));
    0
}

fn fail_counted(always: bool) -> i32 {
    let count = bump_count();

    if always || count == 1 {
        eprintln!(
            "{}",
            if always {
                "ERROR: still failed"
            } else {
                "ERROR: anonymous failed"
            }
        );
        return 1;
    }

    0
}

fn bump_count() -> u32 {
    let Ok(path) = env::var("YDLS_COUNT") else {
        return 1;
    };
    let current = fs::read_to_string(&path)
        .ok()
        .and_then(|text| text.trim().parse().ok())
        .unwrap_or(0);
    let next = current + 1;
    fs::write(path, format!("{next}\n")).unwrap();
    next
}
