use std::fs::{self, File};
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, Instant};

const YOUTUBE: &str = "https://www.youtube.com/watch?v=jNQXAC9IVRw\n";
const SOUNDCLOUD: &str = "https://soundcloud.com/forss/flickermood\n";

fn suite_lock() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: Mutex<()> = Mutex::new(());
    LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn wrapper() -> &'static str {
    env!("CARGO_BIN_EXE_yt-dlp-wrapper")
}

fn fake() -> &'static str {
    env!("CARGO_BIN_EXE_fake-yt-dlp")
}

struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let path = std::env::temp_dir().join(format!(
            "ydls-wraptest-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct Output {
    code: i32,
    stderr: String,
    args: String,
    dir: PathBuf,
}

fn prepare(root: &Path, name: &str) -> (PathBuf, PathBuf) {
    let dir = root.join(name);
    fs::create_dir_all(&dir).unwrap();
    let jar = dir.join("cookies.txt");
    fs::write(
        &jar,
        "# Netscape HTTP Cookie File\n.example.com\tTRUE\t/\tTRUE\t0\tkeep_me\tone\n",
    )
    .unwrap();
    fs::set_permissions(&jar, fs::Permissions::from_mode(0o660)).unwrap();
    let args_file = root.join(format!("{name}.args"));
    File::create(&args_file).unwrap();
    (dir, args_file)
}

fn command(dir: &Path, args_file: &Path, mode: &str, extra: &[(&str, &str)]) -> Command {
    let mut cmd = Command::new(wrapper());
    cmd.env("YDLS_REAL_BIN", fake())
        .env("YDLS_JAR_DIR", dir)
        .env("YDLS_ARGS", args_file)
        .env("YDLS_FAKE", mode)
        .env_remove("YDLS_FAKE_CODE")
        .env_remove("YDLS_COOKIE_NAME")
        .env_remove("YDLS_COUNT")
        .env_remove("YDLS_YOUTUBE_AUTH")
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    for (key, value) in extra {
        cmd.env(key, value);
    }

    cmd
}

fn run(
    root: &Path,
    name: &str,
    mode: &str,
    extra: &[(&str, &str)],
    args: &[&str],
    stdin_text: Option<&str>,
) -> Output {
    let (dir, args_file) = prepare(root, name);
    let mut cmd = command(&dir, &args_file, mode, extra);
    cmd.args(args);

    let output = if let Some(text) = stdin_text {
        cmd.stdin(Stdio::piped());
        let mut child = cmd.spawn().unwrap();
        {
            let mut stdin = child.stdin.take().unwrap();
            stdin.write_all(text.as_bytes()).unwrap();
        }
        child.wait_with_output().unwrap()
    } else {
        cmd.stdin(Stdio::null()).output().unwrap()
    };

    Output {
        code: output.status.code().unwrap_or(1),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
        args: fs::read_to_string(&args_file).unwrap_or_default(),
        dir,
    }
}

fn sections(text: &str) -> Vec<Vec<&str>> {
    let mut sections = Vec::new();
    let mut current = None;

    for line in text.lines() {
        if line == "---" {
            if let Some(section) = current.replace(Vec::new()) {
                sections.push(section);
            }

            continue;
        }

        current.get_or_insert_with(Vec::new).push(line);
    }

    if let Some(section) = current {
        sections.push(section);
    }

    sections
}

fn processes_using(args_file: &Path) -> Vec<u32> {
    let needle = format!("YDLS_ARGS={}\0", args_file.display());
    let mut found = Vec::new();
    let self_pid = std::process::id();
    let Ok(proc) = fs::read_dir("/proc") else {
        return found;
    };

    for entry in proc.flatten() {
        let Ok(pid) = entry.file_name().to_string_lossy().parse::<u32>() else {
            continue;
        };

        if pid == self_pid {
            continue;
        }

        let Ok(environ) = fs::read(entry.path().join("environ")) else {
            continue;
        };

        if environ
            .windows(needle.len())
            .any(|window| window == needle.as_bytes())
        {
            found.push(pid);
        }
    }

    found
}

fn wait_until_gone(args_file: &Path) {
    let deadline = Instant::now() + Duration::from_secs(4);

    while Instant::now() < deadline {
        if processes_using(args_file).is_empty() {
            return;
        }

        thread::sleep(Duration::from_millis(50));
    }

    panic!("leftover processes for {}", args_file.display());
}

fn fake_processes() -> Vec<u32> {
    let needle = fake();
    let mut found = Vec::new();
    let Ok(proc) = fs::read_dir("/proc") else {
        return found;
    };

    for entry in proc.flatten() {
        let Ok(pid) = entry.file_name().to_string_lossy().parse::<u32>() else {
            continue;
        };
        let Ok(exe) = fs::read_link(entry.path().join("exe")) else {
            continue;
        };

        if exe == Path::new(needle) {
            found.push(pid);
        }
    }

    found
}

#[test]
fn sections_split_on_markers() {
    let parsed = sections("---\n--a\n---\n--cookies\n");

    assert_eq!(parsed.len(), 2);
    assert_eq!(parsed[0], ["--a"]);
    assert_eq!(parsed[1], ["--cookies"]);
}

#[test]
fn exit_code_is_forwarded() {
    let _guard = suite_lock();
    let root = TempDir::new();
    let output = run(
        &root.0,
        "exitcode",
        "exit",
        &[("YDLS_FAKE_CODE", "7")],
        &["--skip-download"],
        None,
    );

    assert_eq!(output.code, 7);
    wait_until_gone(&root.0.join("exitcode.args"));
}

#[test]
fn youtube_can_be_forced_onto_mweb() {
    let _guard = suite_lock();
    let root = TempDir::new();
    let output = run(
        &root.0,
        "force",
        "exit",
        &[("YDLS_YOUTUBE_AUTH", "mweb")],
        &["--batch-file", "-", "--no-playlist"],
        Some(YOUTUBE),
    );
    let parsed = sections(&output.args);

    assert_eq!(parsed.len(), 1);
    assert!(parsed[0].contains(&"--cookies"));
    assert!(
        parsed[0]
            .iter()
            .any(|line| line.contains("player_client=mweb"))
    );
    assert!(
        !parsed[0]
            .iter()
            .any(|line| line.contains("player_client=visionos"))
    );
    wait_until_gone(&root.0.join("force.args"));
}

#[test]
fn youtube_skips_the_jar() {
    let _guard = suite_lock();
    let root = TempDir::new();
    let output = run(
        &root.0,
        "yt",
        "exit",
        &[],
        &["--batch-file", "-", "--no-playlist"],
        Some(YOUTUBE),
    );
    let lines = sections(&output.args)
        .into_iter()
        .flatten()
        .collect::<Vec<_>>();

    assert!(!lines.contains(&"--cookies"));
    assert!(
        lines
            .iter()
            .any(|line| line.contains("player_client=visionos"))
    );
    assert!(lines.iter().any(|line| line.contains("https:native")));
    wait_until_gone(&root.0.join("yt.args"));
}

#[test]
fn soundcloud_keeps_the_jar() {
    let _guard = suite_lock();
    let root = TempDir::new();
    let output = run(
        &root.0,
        "sc",
        "exit",
        &[],
        &["--batch-file", "-", "--no-playlist"],
        Some(SOUNDCLOUD),
    );
    let lines = sections(&output.args)
        .into_iter()
        .flatten()
        .collect::<Vec<_>>();

    assert!(lines.contains(&"--cookies"));
    wait_until_gone(&root.0.join("sc.args"));
}

#[test]
fn added_cookie_is_merged() {
    let _guard = suite_lock();
    let root = TempDir::new();
    let output = run(
        &root.0,
        "add",
        "add",
        &[("YDLS_COOKIE_NAME", "added")],
        &["--skip-download"],
        None,
    );
    let jar = fs::read_to_string(output.dir.join("cookies.txt")).unwrap();

    assert!(jar.contains("keep_me"));
    assert!(jar.contains("added"));
    wait_until_gone(&root.0.join("add.args"));
}

#[test]
fn truncated_jar_is_rejected() {
    let _guard = suite_lock();
    let root = TempDir::new();
    let (dir, args_file) = prepare(&root.0, "bad");
    let before = fs::read(dir.join("cookies.txt")).unwrap();
    let output = command(&dir, &args_file, "bad", &[])
        .arg("--skip-download")
        .stdin(Stdio::null())
        .output()
        .unwrap();

    assert!(output.status.success());
    assert_eq!(fs::read(dir.join("cookies.txt")).unwrap(), before);
    wait_until_gone(&args_file);
}

#[test]
fn deletion_is_merged() {
    let _guard = suite_lock();
    let root = TempDir::new();
    let output = run(&root.0, "drop", "drop-old", &[], &["--skip-download"], None);
    let jar = fs::read_to_string(output.dir.join("cookies.txt")).unwrap();

    assert!(jar.contains("only_new"));
    assert!(!jar.contains("keep_me"));
    wait_until_gone(&root.0.join("drop.args"));
}

#[test]
fn sigkill_saves_a_clean_jar() {
    let _guard = suite_lock();
    let root = TempDir::new();
    let (dir, args_file) = prepare(&root.0, "hold");
    let mut child = command(&dir, &args_file, "hold", &[])
        .arg("--skip-download")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();

    thread::sleep(Duration::from_millis(400));
    let _ = child.kill();
    let _ = child.wait();

    let deadline = Instant::now() + Duration::from_secs(3);
    let jar_path = dir.join("cookies.txt");
    let mut jar = String::new();

    while Instant::now() < deadline {
        jar = fs::read_to_string(&jar_path).unwrap_or_default();

        if jar.contains("keep_me")
            && jar.contains("\theld\t")
            && processes_using(&args_file).is_empty()
        {
            return;
        }

        thread::sleep(Duration::from_millis(50));
    }

    panic!("grace merge failed: {jar}");
}

#[test]
fn stubborn_process_is_not_merged() {
    let _guard = suite_lock();
    let root = TempDir::new();
    let (dir, args_file) = prepare(&root.0, "stub");
    let before = fs::read(dir.join("cookies.txt")).unwrap();
    let mut child = command(&dir, &args_file, "stubborn", &[])
        .arg("--skip-download")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();

    thread::sleep(Duration::from_millis(400));
    let _ = child.kill();
    let _ = child.wait();
    wait_until_gone(&args_file);

    assert_eq!(fs::read(dir.join("cookies.txt")).unwrap(), before);
}

#[test]
fn concurrent_adds_stay_isolated() {
    let _guard = suite_lock();
    let root = TempDir::new();
    let (dir, alpha_args) = prepare(&root.0, "both");
    let beta_args = root.0.join("beta.args");
    File::create(&beta_args).unwrap();
    let mut alpha = command(&dir, &alpha_args, "add", &[("YDLS_COOKIE_NAME", "alpha")])
        .arg("--skip-download")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut beta = command(&dir, &beta_args, "add", &[("YDLS_COOKIE_NAME", "beta")])
        .arg("--skip-download")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let _ = alpha.wait();
    let _ = beta.wait();
    let jar = fs::read_to_string(dir.join("cookies.txt")).unwrap();

    assert!(jar.contains("alpha"), "{jar}");
    assert!(jar.contains("beta"), "{jar}");
    assert!(jar.contains("keep_me"), "{jar}");
    wait_until_gone(&alpha_args);
    wait_until_gone(&beta_args);
}

#[test]
fn anonymous_failure_retries_with_mweb() {
    let _guard = suite_lock();
    let root = TempDir::new();
    let count = root.0.join("retry.count");
    File::create(&count).unwrap();
    let output = run(
        &root.0,
        "retry",
        "fail-once",
        &[("YDLS_COUNT", count.to_str().unwrap())],
        &["--batch-file", "-", "--no-playlist"],
        Some(YOUTUBE),
    );
    let parsed = sections(&output.args);

    assert_eq!(output.code, 0);
    assert_eq!(parsed.len(), 2);
    assert!(!parsed[0].contains(&"--cookies"));
    assert!(
        parsed[0]
            .iter()
            .any(|line| line.contains("player_client=visionos"))
    );
    assert!(parsed[1].contains(&"--cookies"));
    assert!(
        parsed[1]
            .iter()
            .any(|line| line.contains("player_client=mweb"))
    );
    assert!(!output.stderr.contains("ERROR:"), "{}", output.stderr);
    wait_until_gone(&root.0.join("retry.args"));
}

#[test]
fn soundcloud_failure_does_not_retry() {
    let _guard = suite_lock();
    let root = TempDir::new();
    let count = root.0.join("noret.count");
    File::create(&count).unwrap();
    let output = run(
        &root.0,
        "noret",
        "fail-once",
        &[("YDLS_COUNT", count.to_str().unwrap())],
        &["--batch-file", "-", "--no-playlist"],
        Some(SOUNDCLOUD),
    );

    assert_eq!(output.code, 1);
    assert_eq!(sections(&output.args).len(), 1);
    wait_until_gone(&root.0.join("noret.args"));
}

#[test]
fn no_leftover_fake_processes() {
    let _guard = suite_lock();
    let leftovers = fake_processes();

    assert!(
        leftovers.is_empty(),
        "leftover fake processes {leftovers:?}"
    );
}
