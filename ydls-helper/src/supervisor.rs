//! The detached process that finishes cleanup after YDLS kills the wrapper.

use std::fs;
use std::io;
use std::path::Path;
use std::thread;
use std::time::Duration;

use crate::cookies;

const SIGINT: i32 = 2;
const SIGKILL: i32 = 9;
const SIGHUP: i32 = 1;
const SIG_IGN: usize = 1;

unsafe extern "C" {
    fn kill(pid: i32, sig: i32) -> i32;
    fn getpgrp() -> i32;
    fn signal(sig: i32, handler: usize) -> usize;
}

struct SupervisedRequest<'a> {
    // The inherited descriptor keeps the request lock held until this process exits.
    _lock_fd: i32,
    dir: &'a Path,
    pidfile: &'a Path,
    cookie: &'a Path,
    snap: &'a Path,
    jar: &'a Path,
    can_merge: bool,
    parent_pid: i32,
}

impl<'a> SupervisedRequest<'a> {
    fn parse(args: &'a [String]) -> Option<Self> {
        let [
            lock_fd,
            dir,
            pidfile,
            cookie,
            snap,
            jar,
            merge_flag,
            parent_pid,
        ] = args
        else {
            return None;
        };
        let lock_fd: i32 = lock_fd.parse().ok()?;
        let parent_pid: i32 = parent_pid.parse().ok()?;
        if lock_fd < 0 || parent_pid <= 1 {
            return None;
        }

        Some(Self {
            _lock_fd: lock_fd,
            dir: Path::new(dir),
            pidfile: Path::new(pidfile),
            cookie: Path::new(cookie),
            snap: Path::new(snap),
            jar: Path::new(jar),
            can_merge: merge_flag == "1",
            parent_pid,
        })
    }
}

pub(crate) fn supervise(args: &[String]) -> i32 {
    unsafe {
        signal(SIGHUP, SIG_IGN);
        signal(SIGINT, SIG_IGN);
    }

    let Some(request) = SupervisedRequest::parse(args) else {
        return 1;
    };
    let mut line = String::new();
    let _ = io::stdin().read_line(&mut line);

    if line.trim_end() != "done" {
        grace(&request);
    }

    let _ = fs::remove_dir_all(request.dir);
    0
}

pub(crate) fn reap_group(child_id: u32) {
    let Ok(pgid) = i32::try_from(child_id) else {
        return;
    };
    let Ok(self_pid) = i32::try_from(std::process::id()) else {
        return;
    };

    if pgid > 1 && pgid != self_pid && pgid != unsafe { getpgrp() } {
        signal_group(pgid, SIGKILL);
    }
}

fn grace(request: &SupervisedRequest<'_>) {
    let pgid = wait_pidfile(request.pidfile);
    let Ok(self_pid) = i32::try_from(std::process::id()) else {
        return;
    };

    if pgid <= 1 || pgid == request.parent_pid || pgid == self_pid || pgid == unsafe { getpgrp() } {
        return;
    }

    signal_group(pgid, SIGINT);

    let mut dead = false;

    for _ in 0..20 {
        if unsafe { kill(pgid, 0) } == 0 {
            thread::sleep(Duration::from_millis(100));
        } else {
            dead = true;
            break;
        }
    }

    signal_group(pgid, SIGKILL);

    if dead && request.can_merge {
        cookies::merge_if_valid(request.snap, request.cookie, request.jar);
    }
}

fn wait_pidfile(path: &Path) -> i32 {
    for _ in 0..50 {
        if let Ok(text) = fs::read_to_string(path)
            && let Ok(pgid) = text.trim().parse::<i32>()
            && pgid > 1
        {
            return pgid;
        }

        thread::sleep(Duration::from_millis(20));
    }

    0
}

fn signal_group(pgid: i32, sig: i32) {
    if pgid <= 1 {
        return;
    }

    unsafe {
        kill(-pgid, sig);
    }
}
