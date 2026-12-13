//! Request directories and cleanup guarded by inherited file locks.

use std::ffi::{CString, c_char};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::io::AsRawFd;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

const LOCK_EX: i32 = 2;
const LOCK_NB: i32 = 4;
const F_GETFD: i32 = 1;
const F_SETFD: i32 = 2;
const FD_CLOEXEC: i32 = 1;
const MERGE_STALE_AFTER_SECS: u64 = 1800;

unsafe extern "C" {
    fn flock(fd: i32, op: i32) -> i32;
    fn fcntl(fd: i32, cmd: i32, ...) -> i32;
    fn mkfifo(path: *const c_char, mode: u32) -> i32;
}

pub(crate) struct RequestDir {
    path: PathBuf,
    lock: File,
}

impl RequestDir {
    pub(crate) fn create(root: &Path, jar_dir: &Path) -> io::Result<Self> {
        // Held only while publishing the directory. A concurrent prune cannot
        // observe the new name until this directory lock is already held.
        let _gate = setup_gate(root)?;
        prune_unlocked(root);
        prune_old_merges(jar_dir);

        let path = root.join(format!("ydls-{}", random_token()));
        fs::create_dir(&path)?;
        let lock = File::open(&path)?;
        lock_exclusive(lock.as_raw_fd())?;
        clear_cloexec(lock.as_raw_fd())?;

        Ok(Self { path, lock })
    }

    pub(crate) fn cookie(&self) -> PathBuf {
        self.path.join("cookies")
    }

    pub(crate) fn snap(&self) -> PathBuf {
        self.path.join("snap")
    }

    pub(crate) fn pidfile(&self) -> PathBuf {
        self.path.join("pid")
    }

    pub(crate) fn stdin_file(&self) -> PathBuf {
        self.path.join("stdin")
    }

    pub(crate) fn open_fifo(&self) -> io::Result<(File, File)> {
        let life = self.path.join("life");
        let _ = fs::remove_file(&life);
        make_fifo(&life)?;
        let parent = OpenOptions::new().read(true).write(true).open(&life)?;
        let supervisor = File::open(&life)?;
        let _ = fs::remove_file(&life);
        Ok((parent, supervisor))
    }

    pub(crate) fn spawn_supervisor(
        &self,
        jar: &Path,
        can_merge: bool,
        supervisor_stdin: File,
    ) -> io::Result<Child> {
        Command::new(std::env::current_exe()?)
            .arg("--ydls-supervise")
            .arg(self.lock.as_raw_fd().to_string())
            .arg(&self.path)
            .arg(self.pidfile())
            .arg(self.cookie())
            .arg(self.snap())
            .arg(jar)
            .arg(if can_merge { "1" } else { "0" })
            .arg(std::process::id().to_string())
            .stdin(Stdio::from(supervisor_stdin))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
    }
}

fn prune_unlocked(root: &Path) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };

    for entry in entries.flatten() {
        if !is_request_dir(&entry.file_name().to_string_lossy()) {
            continue;
        }

        let path = entry.path();
        let Ok(kind) = entry.file_type() else {
            continue;
        };

        if !kind.is_dir() {
            continue;
        }

        let Ok(file) = File::open(&path) else {
            continue;
        };

        if lock_exclusive_nb(file.as_raw_fd()).is_err() {
            continue;
        }

        let _ = fs::remove_dir_all(&path);
    }
}

fn prune_old_merges(jar_dir: &Path) {
    // merge_jars creates `.merge.*` only while it holds cookies.txt.lock, and
    // drops that file before unlocking. If the lock is busy, a merge is in
    // its critical section: leave every temp name alone.
    let Ok(jar_lock) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(jar_dir.join("cookies.txt.lock"))
    else {
        return;
    };

    if lock_exclusive_nb(jar_lock.as_raw_fd()).is_err() {
        return;
    }

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0);
    let Ok(entries) = fs::read_dir(jar_dir) else {
        return;
    };

    for entry in entries.flatten() {
        if !entry.file_name().to_string_lossy().starts_with(".merge.") {
            continue;
        }

        let path = entry.path();

        if older_than(&path, now, MERGE_STALE_AFTER_SECS) {
            let _ = fs::remove_file(path);
        }
    }
}

fn setup_gate(root: &Path) -> io::Result<File> {
    let gate = OpenOptions::new()
        .create(true)
        .append(true)
        .open(root.join(".ydls-gate"))?;
    lock_exclusive(gate.as_raw_fd())?;
    Ok(gate)
}

fn is_request_dir(name: &str) -> bool {
    let Some(token) = name.strip_prefix("ydls-") else {
        return false;
    };

    token.len() == 16 && token.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn older_than(path: &Path, now: u64, seconds: u64) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    let Ok(modified) = meta.modified() else {
        return false;
    };
    let Ok(age) = modified.duration_since(UNIX_EPOCH) else {
        return false;
    };

    now.saturating_sub(age.as_secs()) > seconds
}

fn lock_exclusive(fd: i32) -> io::Result<()> {
    if unsafe { flock(fd, LOCK_EX) } != 0 {
        return Err(io::Error::last_os_error());
    }

    Ok(())
}

fn lock_exclusive_nb(fd: i32) -> io::Result<()> {
    if unsafe { flock(fd, LOCK_EX | LOCK_NB) } != 0 {
        return Err(io::Error::last_os_error());
    }

    Ok(())
}

fn clear_cloexec(fd: i32) -> io::Result<()> {
    let flags = unsafe { fcntl(fd, F_GETFD) };
    if flags < 0 {
        return Err(io::Error::last_os_error());
    }
    if unsafe { fcntl(fd, F_SETFD, flags & !FD_CLOEXEC) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn make_fifo(path: &Path) -> io::Result<()> {
    let Ok(c_path) = CString::new(path.as_os_str().as_bytes()) else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "fifo path contains nul",
        ));
    };

    if unsafe { mkfifo(c_path.as_ptr(), 0o600) } != 0 {
        return Err(io::Error::last_os_error());
    }

    Ok(())
}

fn random_token() -> String {
    let mut buf = [0u8; 8];

    if File::open("/dev/urandom")
        .and_then(|mut file| file.read_exact(&mut buf))
        .is_err()
    {
        buf[..4].copy_from_slice(&std::process::id().to_ne_bytes());
    }

    format!("{:016x}", u64::from_ne_bytes(buf))
}

#[cfg(test)]
mod tests {
    use super::{RequestDir, prune_unlocked};
    use std::fs::{self, File, OpenOptions};
    use std::os::unix::io::AsRawFd;
    use std::time::{Duration, SystemTime};

    fn root() -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!(
            "ydls-prune-{}-{}",
            std::process::id(),
            super::random_token()
        ));
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn age(path: &std::path::Path) {
        let file = File::open(path).unwrap();
        file.set_modified(SystemTime::now() - Duration::from_secs(31 * 60))
            .unwrap();
    }

    #[test]
    fn locked_directory_older_than_30_minutes_is_kept() {
        let root = root();
        let jar = root.join("jar");
        fs::create_dir(&jar).unwrap();
        let request = RequestDir::create(&root, &jar).unwrap();
        fs::write(request.cookie(), "still-live\n").unwrap();
        age(&request.path);
        // The lock fd must stay open across the prune.
        let _held = request.lock.as_raw_fd();
        prune_unlocked(&root);

        assert!(
            request.cookie().is_file(),
            "active request directory was removed"
        );
        drop(request);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn unlocked_directory_older_than_30_minutes_is_removed() {
        let root = root();
        let abandoned = root.join("ydls-0123456789abcdef");
        fs::create_dir(&abandoned).unwrap();
        fs::write(abandoned.join("cookies"), "orphan\n").unwrap();
        age(&abandoned);
        prune_unlocked(&root);

        assert!(!abandoned.exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn stale_merge_file_survives_cleanup_while_the_jar_lock_is_held() {
        let root = root();
        let jar = root.join("jar");
        fs::create_dir(&jar).unwrap();
        let stale = jar.join(".merge.0123456789abcdef");
        fs::write(&stale, "still-merging\n").unwrap();
        age(&stale);
        let lock = OpenOptions::new()
            .create(true)
            .append(true)
            .open(jar.join("cookies.txt.lock"))
            .unwrap();
        super::lock_exclusive(lock.as_raw_fd()).unwrap();
        super::prune_old_merges(&jar);

        assert!(
            stale.is_file(),
            "stale merge cleanup removed a file while cookies.txt.lock was held"
        );
        drop(lock);
        super::prune_old_merges(&jar);
        assert!(!stale.exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn fresh_merge_file_is_kept_when_the_jar_lock_is_free() {
        let root = root();
        let jar = root.join("jar");
        fs::create_dir(&jar).unwrap();
        let fresh = jar.join(".merge.fedcba9876543210");
        fs::write(&fresh, "new\n").unwrap();
        super::prune_old_merges(&jar);

        assert!(fresh.is_file());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn concurrent_creates_keep_their_directories() {
        let root = root();
        let jar = root.join("jar");
        fs::create_dir(&jar).unwrap();
        let mut handles = Vec::new();

        for _ in 0..8 {
            let root = root.clone();
            let jar = jar.clone();
            handles.push(std::thread::spawn(move || {
                RequestDir::create(&root, &jar).unwrap()
            }));
        }

        let created: Vec<_> = handles
            .into_iter()
            .map(|handle| handle.join().unwrap())
            .collect();
        super::prune_unlocked(&root);

        for request in &created {
            assert!(request.path.is_dir(), "concurrent create lost a directory");
        }

        drop(created);
        super::prune_unlocked(&root);

        let left: Vec<_> = fs::read_dir(&root)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name())
            .filter(|name| name != ".ydls-gate" && name != "jar")
            .collect();
        assert!(left.is_empty(), "unlocked request directories remained");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn inherited_lock_keeps_an_old_directory_after_the_creator_exits() {
        let root = root();
        let jar = root.join("jar");
        fs::create_dir(&jar).unwrap();
        let request = RequestDir::create(&root, &jar).unwrap();
        let path = request.path.clone();
        let cookie = request.cookie();
        fs::write(&cookie, "handed-off\n").unwrap();
        age(&path);
        let mut child = std::process::Command::new("sleep")
            .arg("30")
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .unwrap();
        drop(request);
        prune_unlocked(&root);

        assert!(
            cookie.is_file(),
            "inherited lock did not protect the directory"
        );
        let _ = child.kill();
        let _ = child.wait();
        prune_unlocked(&root);
        assert!(!path.exists());
        let _ = fs::remove_dir_all(&root);
    }
}
