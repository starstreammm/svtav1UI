mod device;
mod identity;
mod media;
#[cfg(any(target_os = "macos", windows))]
mod shared_path;
mod suspend;
mod translation;

use anyhow::{bail, Context, Result};
use identity::{Client, Credentials, Ports, Timing};
use log::debug;
use ring::digest::{Context as Digest, SHA256};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Write},
    process::{Command, Stdio},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{
    sync::{mpsc, oneshot, watch},
    time::{self, Instant},
};
use tonic::{Code, Status};

const HELP: &str = "Usage: svt-worker [COMMAND] [-d] [--debug]

    run                 Connect to the saved manager (default)
    pair TOKEN          Pair and run (use - to read the token from stdin)
    --port TLS,MTLS     Override pairing and control ports (pair only; default 33300,33301)
    state               Show connection details and certificate expiry
    reset               Delete local credentials and state after confirmation
    -d                  Run in the background; stop from the Device page (run or pair only)
    --debug             Print detailed diagnostics to stderr (default: off)
    -h, --help          Show this help
    --version           Show the worker version";

struct DebugConsole;

impl log::Log for DebugConsole {
    fn enabled(&self, metadata: &log::Metadata) -> bool {
        // Do not include transport traces or RPC payloads.
        matches!(
            metadata.target().split("::").next(),
            Some("svt_worker" | "svt_inference")
        )
    }

    fn log(&self, record: &log::Record) {
        if self.enabled(record.metadata()) {
            // A detached worker must survive its terminal closing.
            let _ = writeln!(
                std::io::stderr(),
                "{} DEBUG {}",
                httpdate::fmt_http_date(SystemTime::now()),
                record.args()
            );
        }
    }

    fn flush(&self) {}
}

#[derive(Clone, Deserialize, Serialize)]
struct Dialogue {
    prompt: String,
    output: String,
}

#[derive(Clone, Serialize)]
struct Report {
    lease: String,
    request_load: bool,
    phase: String,
    seconds: f64,
    audio_seconds: f64,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    photo_seconds: Vec<f64>,
    #[serde(skip)]
    started: Instant,
    #[serde(skip)]
    paused: Option<Instant>,
    progress: f64,
    detail: String,
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    metrics: HashMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    dialogue: Option<Dialogue>,
    state: &'static str,
}

impl Report {
    fn elapsed(&self) -> f64 {
        (self.paused.unwrap_or_else(Instant::now) - self.started).as_secs_f64()
    }

    fn set_paused(&mut self, paused: bool) {
        if paused {
            self.paused.get_or_insert_with(Instant::now);
        } else if let Some(start) = self.paused.take() {
            self.started += start.elapsed();
        }
    }
}

struct Monitor {
    report: watch::Sender<Report>,
    suspend: watch::Receiver<bool>,
    load: mpsc::Sender<oneshot::Sender<u64>>,
}

impl Dialogue {
    fn new(prompt: &str, output: &str) -> Self {
        // Bound heartbeat size without cutting a UTF-8 sequence or affecting the staged SRT.
        fn preview(text: &str) -> String {
            const LIMIT: usize = 65_536;
            if text.len() <= LIMIT {
                return text.to_owned();
            }
            let start = text.ceil_char_boundary(text.len() - LIMIT + '…'.len_utf8());
            format!("…{}", &text[start..])
        }
        Self {
            prompt: preview(prompt),
            output: preview(output),
        }
    }
}

impl Monitor {
    fn update(&self, progress: f64, detail: impl Into<String>) {
        self.report.send_modify(|r| {
            r.progress = progress.clamp(0., 100.);
            r.detail = detail.into().chars().take(4096).collect();
            debug!("{}: {} {:.2}% {}", r.lease, r.phase, r.progress, r.detail);
        });
    }
}

struct Running {
    report: watch::Receiver<Report>,
    load: mpsc::Receiver<oneshot::Sender<u64>>,
    suspend: watch::Sender<bool>,
    targets: oneshot::Receiver<Vec<String>>,
    task: tokio::task::JoinHandle<()>,
    cancel: Option<oneshot::Sender<()>>,
}

impl Running {
    async fn stop(&mut self) {
        debug!(
            "{}: stopping and cleaning staging files",
            self.report.borrow().lease
        );
        self.cancel.take();
        if self.report.borrow().phase != "llm" {
            self.task.abort();
        }
        // Reap the inference child before removing its staging files.
        let _ = (&mut self.task).await;
        let Ok(targets) = self.targets.try_recv() else {
            return; // Cancelled or failed before opening any targets.
        };
        let prefix = format!("svt-{}-", self.report.borrow().lease);
        for target in &targets {
            let name = std::path::Path::new(target)
                .file_name()
                .and_then(|n| n.to_str());
            if !name.is_some_and(|n| n.starts_with(&prefix)) {
                continue;
            }
            if let Err(error) = std::fs::remove_file(target) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    debug!("Cannot clean {target}: {error}");
                }
            }
        }
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn stop_jobs(jobs: &mut HashMap<String, Running>, batch: &mut Option<translation::Batch>) {
    for (_, mut job) in jobs.drain() {
        job.stop().await;
    }
    translation::unload(batch).await;
}

fn launch(lease: String, job: Value, batch: Option<translation::Batch>) -> Running {
    let (suspend, control) = watch::channel(false);
    let kind = job["kind"].as_str().unwrap_or_default();
    debug!("{lease}: starting {kind}");
    let (cleanup, targets) = oneshot::channel();
    let (tx, report) = watch::channel(Report {
        phase: if kind == "whisper" { "audio" } else { kind }.into(),
        seconds: 0.,
        audio_seconds: 0.,
        photo_seconds: Vec::new(),
        started: Instant::now(),
        paused: None,
        lease,
        request_load: false,
        state: "running",
        progress: 0.,
        detail: "Starting".into(),
        metrics: HashMap::new(),
        dialogue: None,
    });
    let (cancel, cancelled) = oneshot::channel();
    let (load_tx, load) = mpsc::channel(1);
    let monitor = Monitor {
        report: tx,
        suspend: control,
        load: load_tx,
    };
    let task = tokio::spawn(async move {
        let result = async {
            #[cfg(any(target_os = "macos", windows))]
            let job = tokio::task::spawn_blocking(move || shared_path::prepare(job)).await??;
            // Cancellation must remove the exact staging paths used by the encoder.
            let _ = cleanup.send(
                job["targets"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|v| v.as_str().map(String::from))
                    .collect(),
            );
            if let Some(batch) = batch {
                batch.translate(job, &monitor, cancelled).await
            } else {
                media::execute(job, &monitor).await
            }
        }
        .await;
        monitor.report.send_modify(|r| {
            r.seconds = r.elapsed();
            match result {
                Ok(()) => {
                    r.progress = 100.;
                    r.state = "done";
                    debug!("{}: {} finished in {:.2}s", r.lease, r.phase, r.seconds);
                }
                Err(error) => {
                    r.detail = format!("{error:#}").chars().take(4096).collect();
                    r.state = "failed";
                    debug!("{}: {} failed: {:?}", r.lease, r.phase, r.detail);
                }
            }
        });
    });
    Running {
        targets,
        load,
        suspend,
        report,
        task,
        cancel: Some(cancel),
    }
}

#[derive(Deserialize)]
struct ListRequest {
    id: String,
    path: String,
}

#[derive(Deserialize)]
struct CheckRequest {
    id: String,
}

#[derive(Deserialize)]
struct MappingRequest {
    id: String,
    paths: Vec<std::path::PathBuf>,
}

#[derive(Deserialize)]
struct InputRequest {
    lease: String,
    paths: Vec<String>,
}

const INPUT_CHECK_BYTES: u64 = 3 * 1024 * 1024;

struct InputCheck {
    lease: String,
    result: watch::Receiver<Option<Value>>,
}

impl InputCheck {
    fn start(request: InputRequest) -> Self {
        let (tx, result) = watch::channel(None);
        let lease = request.lease;
        debug!("{lease}: checking {} inputs", request.paths.len());
        let id = lease.clone();
        tokio::task::spawn_blocking(move || {
            let mut buffer = vec![0; 1024 * 1024];
            let mut hashes = Vec::with_capacity(request.paths.len());
            #[cfg(any(target_os = "macos", windows))]
            let mut resolver = shared_path::Resolver::default();
            for path in request.paths {
                if tx.is_closed() {
                    return;
                }
                #[cfg(any(target_os = "macos", windows))]
                let result = resolver
                    .input(path.as_ref())
                    .and_then(|input| checksum(&input, &mut buffer, &tx));
                #[cfg(not(any(target_os = "macos", windows)))]
                let result = checksum(path.as_ref(), &mut buffer, &tx);
                match result {
                    Ok(hash) => {
                        hashes.push(hash);
                        debug!("{id}: checked input {}", hashes.len());
                    }
                    Err(error) => {
                        debug!("{id}: input check failed: {error}");
                        tx.send_replace(Some(
                            json!({"lease": id, "error": format!("{path}: {error}")}),
                        ));
                        return;
                    }
                }
            }
            tx.send_replace(Some(json!({"lease": id, "sha256": hashes})));
        });
        Self { lease, result }
    }
}

fn checksum(
    path: &std::path::Path,
    buffer: &mut [u8],
    tx: &watch::Sender<Option<Value>>,
) -> Result<String> {
    if !std::fs::metadata(path)?.is_file() {
        bail!("Not a regular file");
    }
    let mut file = File::open(path)?.take(INPUT_CHECK_BYTES);
    let mut digest = Digest::new(&SHA256);
    while !tx.is_closed() {
        let count = file.read(buffer)?;
        if count == 0 {
            return Ok(digest
                .finish()
                .as_ref()
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect());
        }
        digest.update(&buffer[..count]);
    }
    bail!("Input check cancelled")
}

#[derive(Deserialize)]
struct Reply {
    #[serde(flatten)]
    timing: Timing,
    job: Option<Value>,
    cancel: Vec<String>,
    recheck: bool,
    suspend: bool,
    #[serde(default)]
    stop: bool,
    #[serde(default)]
    keep_llm: bool,
    load_for_ms: Option<u64>,
    check: Option<CheckRequest>,
    mapping: Option<MappingRequest>,
    ls: Option<ListRequest>,
    input_check: Option<InputRequest>,
}

async fn run(mut auth: Credentials, mut paired: bool, detached: bool) -> Result<()> {
    let mut client: Option<Client> = None;
    let mut timing = auth.last_timing()?;
    let mut last_status = "";
    let mut system = device::system();
    let mut jobs: HashMap<String, Running> = HashMap::new();
    let mut batch: Option<translation::Batch> = None;
    let mut inventory = if paired {
        None // Enrollment already sent the inventory.
    } else {
        Some(device::inventory(&system).await?)
    };
    let mut refresh: Option<tokio::task::JoinHandle<Result<Value>>> = None;
    let mut probe: Option<tokio::task::JoinHandle<(&'static str, Value)>> = None;
    let mut checking: Option<InputCheck> = None;
    let mut last_contact = Instant::now();
    let mut withdrawn = false;
    let mut interval = time::interval(Duration::from_millis(833));
    interval.set_missed_tick_behavior(time::MissedTickBehavior::Skip);
    let stop = shutdown();
    tokio::pin!(stop);
    loop {
        let result = tokio::select! {
            _ = interval.tick() => None,
            result = async { probe.as_mut().unwrap().await }, if probe.is_some() => {
                probe = None;
                match result {
                    Ok(value) => Some(value),
                    Err(error) => {
                        debug!("Worker probe failed: {error}");
                        None
                    }
                }
            }
            _ = &mut stop => break,
        };
        if let Some(handle) = &mut refresh {
            if handle.is_finished() {
                inventory = Some(handle.await??);
                refresh = None;
            }
        }
        system.refresh_cpu_usage();
        system.refresh_memory();
        let reports: Vec<_> = jobs
            .values()
            .map(|job| {
                let mut r = job.report.borrow().clone();
                r.request_load = !job.load.is_empty();
                // Photo progress and active seconds must describe the same completed prefix.
                if r.state == "running" && r.phase != "photo" {
                    r.seconds = r.elapsed();
                }
                if job.task.is_finished()
                    && r.state == "running"
                    && job.report.has_changed().is_err()
                {
                    r.state = "failed";
                    r.detail = "Task ended unexpectedly".into();
                }
                r
            })
            .collect();
        let mut request = json!({
            "cpu": system.global_cpu_usage().clamp(0., 100.),
            "memory": system.used_memory(),
            "inventory": inventory,
            "reports": reports,
            "input_check": checking.as_ref().and_then(|check| check.result.borrow().clone()),
            "background": detached,
            "can_stop": true,
            "offline": withdrawn,
        });
        if let Some((kind, report)) = result {
            request[kind] = report;
        }
        let sent = SystemTime::now();
        let exchange = async {
            if client.is_none() {
                if !paired {
                    debug!("Renewing worker credentials");
                    auth.renew().await?;
                    timing = auth.timing();
                }
                paired = false;
                client = Some(auth.client().await?);
            }
            debug!("Sending heartbeat with {} reports", reports.len());
            let response = client.as_mut().unwrap().heartbeat(&request).await?;
            Ok(serde_json::from_str(&response)?)
        };
        let response: Result<Reply> = match tokio::select! {
            _ = &mut stop => break,
            result = time::timeout(Duration::from_secs(10), exchange) => result,
        } {
            Ok(result) => result,
            Err(_) => Err(Status::deadline_exceeded("Connection timed out").into()),
        };
        let reply = match response {
            Ok(reply) => reply,
            Err(error) => {
                client = None;
                let code = error.downcast_ref::<Status>().map(Status::code);
                if code == Some(Code::NotFound) {
                    checking = None;
                    probe = None;
                    if let Some(handle) = refresh.take() {
                        handle.abort();
                    }
                    stop_jobs(&mut jobs, &mut batch).await;
                    auth.record("Pairing required", timing)?;
                    debug!("Manager has no record of this worker. Starting fresh pairing.");
                    auth = Credentials::pair("-", auth.ports).await?;
                    paired = true;
                    timing = auth.timing();
                    last_status = "";
                    inventory = None;
                    continue;
                }
                if code == Some(Code::PermissionDenied) {
                    auth.record("Certificate rejected", timing)?;
                    bail!("Certificate rejected. Pair this worker again.");
                }
                if code.is_none() && !error.is::<tonic::transport::Error>() {
                    return Err(error);
                }
                let status = if code == Some(Code::FailedPrecondition) {
                    "Waiting for confirmation on the Device page"
                } else {
                    "Disconnected"
                };
                if status != last_status {
                    debug!("{status}: {error}");
                    auth.record(status, timing)?;
                    last_status = status;
                }
                if last_contact.elapsed() > Duration::from_secs(15)
                    && (!jobs.is_empty() || checking.is_some() || batch.is_some())
                {
                    withdrawn = true;
                    checking = None;
                    stop_jobs(&mut jobs, &mut batch).await;
                }
                continue;
            }
        };
        if reply.stop {
            break;
        }
        last_contact = Instant::now();
        withdrawn = false;
        inventory = None;
        if last_status != "Connected" {
            debug!("Connected to {}", auth.host);
            last_status = "Connected";
        }
        timing = reply.timing;
        auth.record(last_status, timing)?;
        // Keep reporting the result until the manager finishes its own read.
        match reply.input_check {
            Some(request) => {
                if checking
                    .as_ref()
                    .is_none_or(|check| check.lease != request.lease)
                {
                    checking = Some(InputCheck::start(request));
                }
            }
            None => checking = None,
        }
        // Slow mounts must not block normal heartbeats or running jobs.
        if probe.is_none() {
            if let Some(request) = reply.mapping {
                debug!("Checking {} mapped paths", request.paths.len());
                probe = Some(tokio::task::spawn_blocking(move || {
                    let report = match device::mapping_challenges(&request.paths, &request.id) {
                        Ok(()) => json!({"id": request.id}),
                        Err(error) => json!({"id": request.id, "error": format!("{error:#}")}),
                    };
                    ("mapping", report)
                }));
            } else if let Some(request) = reply.ls {
                debug!("Listing model directory");
                probe = Some(tokio::task::spawn_blocking(move || {
                    let report = match device::list_models(&request.path) {
                        Ok((dir, file)) => json!({"id": request.id, "dir": dir, "file": file}),
                        Err(error) => json!({
                            "id": request.id, "dir": [], "file": [], "error": error.to_string()
                        }),
                    };
                    ("ls", report)
                }));
            } else if let Some(request) = reply.check {
                debug!("Checking installed tools");
                probe = Some(tokio::task::spawn_blocking(move || {
                    let report = match device::presence() {
                        Ok(presence) => json!({"id": request.id, "presence": presence}),
                        Err(error) => json!({"id": request.id, "error": error.to_string()}),
                    };
                    ("check", report)
                }));
            }
        }
        for report in reports {
            let job = jobs.get_mut(&report.lease).unwrap();
            if reply.cancel.contains(&report.lease) {
                job.cancel.take();
                // Keep heartbeats running until the inference child has exited.
                if report.phase == "llm" && !job.task.is_finished() {
                    continue;
                }
                job.stop().await;
                jobs.remove(&report.lease);
            } else if report.state != "running" {
                jobs.remove(&report.lease);
            } else if report.request_load {
                if let Some(ms) = reply.load_for_ms {
                    debug!("{}: model load granted for {ms} ms", report.lease);
                    // Count the whole exchange against the grant, using only the worker's clock.
                    let before = sent.duration_since(UNIX_EPOCH)?.as_millis() as u64 + ms;
                    let _ = job.load.try_recv()?.send(before);
                }
            } else if report.phase != "llm" {
                job.suspend.send_if_modified(|paused| {
                    let changed = *paused != reply.suspend;
                    *paused = reply.suspend;
                    changed
                });
            }
        }
        if !reply.keep_llm && !jobs.values().any(|job| job.report.borrow().phase == "llm") {
            translation::unload(&mut batch).await;
        }
        if reply.recheck
            && reply.job.is_none()
            && batch.is_none()
            && checking.is_none()
            && refresh.is_none()
            && jobs.is_empty()
        {
            refresh = Some(tokio::spawn(async {
                device::inventory(&device::system()).await
            }));
        }
        if let Some(job) = reply.job {
            let lease = job["lease"].as_str().context("Missing lease")?.to_owned();
            jobs.entry(lease.clone()).or_insert_with(|| {
                let translator =
                    (job["kind"] == "llm").then(|| batch.get_or_insert_default().clone());
                launch(lease, job, translator)
            });
        }
    }
    debug!("Stopping worker");
    drop(checking);
    if let Some(handle) = refresh {
        handle.abort();
    }
    stop_jobs(&mut jobs, &mut batch).await;
    if let Some(mut client) = client {
        let message = json!({"offline":true,"cpu":0,"memory":0,"reports":[]});
        match time::timeout(Duration::from_secs(2), client.heartbeat(&message)).await {
            Ok(Ok(_)) => {}
            Ok(Err(error)) => debug!("Could not report shutdown: {error}"),
            Err(_) => debug!("Timed out reporting shutdown"),
        }
    }
    Ok(())
}

fn background(guard: File) -> Result<()> {
    let mut child = Command::new(std::env::current_exe()?);
    child
        .args(["run", "-d"])
        .env("SVT_WORKER_DETACHED", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null());
    if log::log_enabled!(log::Level::Debug) {
        child.arg("--debug");
    } else {
        child.stderr(Stdio::null());
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: setsid is async-signal-safe and runs before exec in the child.
        unsafe {
            child.pre_exec(|| {
                if libc::setsid() == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        child.creation_flags(0x08000000 | 0x00000200); // CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP
    }
    drop(guard);
    let worker = child.spawn()?;
    println!("Started worker PID {}", worker.id());
    Ok(())
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    let mut args: Vec<_> = std::env::args().skip(1).collect();
    if let Some(index) = args.iter().position(|arg| arg == "--debug") {
        args.remove(index);
        log::set_logger(&DebugConsole).expect("Worker logger already initialized");
        log::set_max_level(log::LevelFilter::Debug);
    }
    if args == ["--inference-child"] {
        return translation::serve();
    }
    let detach = args.iter().position(|arg| arg == "-d");
    if let Some(index) = detach {
        args.remove(index);
    }
    let detach = detach.is_some();
    let pairing = match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        [] | ["run"] => None,
        ["pair", token] => Some((*token, Ports::default())),
        ["pair", token, "--port", ports] | ["pair", "--port", ports, token] => {
            Some((*token, ports.parse::<Ports>()?))
        }
        ["-h" | "--help"] if !detach => {
            println!("{HELP}");
            return Ok(());
        }
        ["--version"] if !detach => {
            println!("svt-worker {}", env!("CARGO_PKG_VERSION"));
            return Ok(());
        }
        ["reset"] if !detach => return identity::reset(),
        ["state"] if !detach => {
            if let Some(auth) = Credentials::load()? {
                auth.show()?;
            } else {
                println!("State: Not paired");
            }
            return Ok(());
        }
        _ => bail!("{HELP}"),
    };
    let guard = identity::lock()?.context("This worker is already running")?;
    let paired = pairing.is_some();
    let auth = match pairing {
        Some((token, ports)) => Credentials::pair(token, ports).await?,
        None => Credentials::load()?.context("First run: svt-worker pair TOKEN")?,
    };
    if detach && std::env::var_os("SVT_WORKER_DETACHED").is_none() {
        return background(guard);
    }
    run(auth, paired, detach).await
}

async fn shutdown() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        let mut terminate = signal(SignalKind::terminate()).expect("SIGTERM handler");
        tokio::select! {
            _ = terminate.recv() => {},
            _ = tokio::signal::ctrl_c() => {},
        }
    }
    #[cfg(windows)]
    let _ = tokio::signal::ctrl_c().await;
}
