//! One private child per translation batch. A native load or GPU call can block
//! without ever reaching a token callback, so cancellation must not depend on it.
use crate::{media::EXECUTION, Dialogue, Monitor};
use anyhow::{bail, Context, Result};
use log::debug;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    io::{self, BufRead, Write},
    process::Stdio,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::{Child, ChildStdout, Command},
    sync::{oneshot, Mutex, RwLockWriteGuard},
    time,
};

#[derive(Serialize, Deserialize)]
enum Event {
    RequestLoad,
    Progress(f64, String),
    Dialogue(Dialogue),
    Finished(Result<(), String>),
}

fn send(event: Event) -> Result<()> {
    // Native libraries can also print diagnostics to stdout. JSON escapes the
    // record separator, so it cannot be confused with subtitle text.
    let mut out = io::stdout().lock();
    writeln!(out, "\x1e{}", serde_json::to_string(&event)?)?;
    out.flush()?;
    Ok(())
}

// The child never opens the worker identity or connects to the manager.
pub fn serve() -> Result<()> {
    svt_inference::discover()?;
    let mut model = None;
    let mut lines = io::stdin().lock().lines();
    while let Some(line) = lines.next() {
        let job: Value = serde_json::from_str(&line?)?;
        let cancelled = AtomicBool::new(false);
        let report = |event| {
            if send(event).is_err() {
                cancelled.store(true, Ordering::Release);
            }
        };
        let result = svt_inference::translate(
            &mut model,
            &job,
            &cancelled,
            || {
                if job["check_llm_load"] == true {
                    loop {
                        send(Event::RequestLoad)?;
                        let grant = lines.next().context("Missing load permission")??;
                        let before = grant.parse::<u64>()?;
                        if SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis()
                            < before as u128
                        {
                            break;
                        }
                    }
                }
                Ok(())
            },
            |percent, detail| report(Event::Progress(percent, detail)),
            |prompt, output| report(Event::Dialogue(Dialogue::new(prompt, output))),
        );
        send(Event::Finished(
            result.map_err(|error| format!("{error:#}")),
        ))?;
    }
    // EOF ends the batch: Model::drop invokes svt_unload before process exit.
    Ok(())
}

struct Inference {
    child: Child,
    events: Lines<BufReader<ChildStdout>>,
    _exclusive: RwLockWriteGuard<'static, ()>,
}

impl Inference {
    async fn start() -> Result<Self> {
        let exclusive = EXECUTION.write().await;
        debug!("Starting local inference");
        let mut command = Command::new(std::env::current_exe()?);
        command.arg("--inference-child");
        if log::log_enabled!(log::Level::Debug) {
            command.arg("--debug");
        } else {
            command.stderr(Stdio::null());
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .context("Starting local inference")?;
        let events = BufReader::new(child.stdout.take().unwrap()).lines();
        Ok(Self {
            child,
            events,
            _exclusive: exclusive,
        })
    }

    async fn request(&mut self, job: Value, monitor: &Monitor) -> Result<()> {
        let mut line = serde_json::to_vec(&job)?;
        line.push(b'\n');
        self.child.stdin.as_mut().unwrap().write_all(&line).await?;
        while let Some(line) = self.events.next_line().await? {
            let Some((_, line)) = line.split_once('\x1e') else {
                debug!("{line}");
                continue;
            };
            match serde_json::from_str(&line).context("Invalid local inference response")? {
                Event::RequestLoad => {
                    debug!("Requesting permission to load the local model");
                    let (tx, rx) = oneshot::channel();
                    monitor.load.send(tx).await.context("Worker stopped")?;
                    let grant = format!("{}\n", rx.await?);
                    self.child
                        .stdin
                        .as_mut()
                        .unwrap()
                        .write_all(grant.as_bytes())
                        .await?;
                }
                Event::Progress(percent, detail) => monitor.update(percent, detail),
                Event::Dialogue(dialogue) => {
                    monitor.report.send_modify(|r| r.dialogue = Some(dialogue))
                }
                Event::Finished(result) => return result.map_err(anyhow::Error::msg),
            }
        }
        bail!(
            "Local inference exited unexpectedly: {}",
            self.child.wait().await?
        )
    }
}

#[derive(Clone, Default)]
pub struct Batch(Arc<Mutex<Option<Inference>>>);

impl Batch {
    pub async fn translate(
        &self,
        job: Value,
        monitor: &Monitor,
        mut cancelled: oneshot::Receiver<()>,
    ) -> Result<()> {
        let mut slot = self.0.lock().await;
        if slot.is_none() {
            *slot = Some(tokio::select! {
                biased;
                _ = &mut cancelled => bail!("Cancelled"),
                process = Inference::start() => process?,
            });
        }
        let process = slot.as_mut().unwrap();
        let result = tokio::select! {
            biased;
            _ = cancelled => Err(anyhow::anyhow!("Cancelled")),
            result = process.request(job, monitor) => result,
        };
        if result.is_err() {
            // Never reuse a cancelled stream or let it write after lease cleanup.
            let mut process = slot.take().unwrap();
            process
                .child
                .kill()
                .await
                .context("Stopping local inference")?;
        }
        result
    }
}

pub async fn unload(batch: &mut Option<Batch>) {
    let Some(batch) = batch.take() else { return };
    let Some(mut process) = batch.0.lock().await.take() else {
        return;
    };
    // Child::wait closes stdin. Allow a normal unload on EOF before forcing exit.
    match time::timeout(Duration::from_millis(500), process.child.wait()).await {
        Ok(Ok(status)) if !status.success() => debug!("Local inference exited: {status}"),
        Ok(Ok(_)) => {}
        Ok(Err(error)) => debug!("Waiting for local inference: {error}"),
        Err(_) => {
            if let Err(error) = process.child.kill().await {
                debug!("Stopping local inference: {error}");
            }
        }
    }
}
