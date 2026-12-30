use crate::Monitor;
use anyhow::{bail, ensure, Context, Result};
use serde_json::Value;
use std::{collections::HashMap, path::Path, process::Stdio};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::Command,
    sync::{mpsc, oneshot},
};

fn text<'a>(data: &'a Value, key: &str) -> Result<&'a str> {
    data[key].as_str().with_context(|| format!("Missing {key}"))
}

fn filter(options: &Value) -> Result<String> {
    let mut filters = vec![];
    let sar = text(options, "sar_fix")?;
    let color = text(options, "zscale")?;
    ensure!(
        sar.is_empty() || (sar.starts_with("scale=") && !sar.contains([',', ';', '[', ']'])),
        "Invalid scale"
    );
    ensure!(
        color.starts_with("zscale=")
            && color
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "_-=.:".contains(c)),
        "Invalid colorspace"
    );
    if !sar.is_empty() {
        filters.push(sar.to_owned());
    }
    filters.push("pad=ceil(iw/2)*2:ceil(ih/2)*2".into());
    match options["rotate"].as_u64() {
        Some(i @ 0..=3) => filters.push(format!("transpose={i}")),
        Some(4) => filters.push("hflip".into()),
        Some(5) => filters.push("vflip".into()),
        Some(6) => filters.push("hflip,vflip".into()),
        _ => {}
    }
    let format = options
        .get("output_pix_fmt")
        .unwrap_or(&options["pix_fmt"])
        .as_str()
        .context("Missing pixel format")?;
    ensure!(
        matches!(format, "yuv420p" | "yuv420p10le"),
        "SVT-AV1 requires yuv420p or yuv420p10le"
    );
    filters.extend(["setsar=1".into(), color.into(), format!("format={format}")]);
    Ok(filters.join(","))
}

fn ffmpeg() -> Command {
    let mut cmd = Command::new("ffmpeg");
    cmd.args(["-nostdin", "-v", "error", "-n", "-progress", "pipe:1"]);
    cmd
}

async fn run(cmd: &mut Command, monitor: &Monitor, duration: f64) -> Result<()> {
    let mut suspend = monitor.suspend.clone();
    // A pause can arrive between two FFmpeg processes in a photo lease.
    if *suspend.borrow() {
        monitor.report.send_modify(|r| r.set_paused(true));
    }
    suspend.wait_for(|paused| !*paused).await?;
    monitor.report.send_modify(|r| r.set_paused(false));
    let mut child = cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .with_context(|| format!("Starting {:?}", cmd.as_std().get_program()))?;
    let mut stdout = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut stderr = BufReader::new(child.stderr.take().unwrap()).lines();
    let (mut out, mut err) = (true, true);
    let mut tail = String::new();
    let mut metrics = HashMap::new();
    let mut progress = 0.0_f64;
    while out || err {
        tokio::select! {
            changed = suspend.changed() => {
                changed?;
                let pause = *suspend.borrow_and_update();
                if let Some(pid) = child.id() {
                    crate::suspend::set(pid, pause)?;
                    monitor.report.send_modify(|r| r.set_paused(pause));
                }
            }
            line = stdout.next_line(), if out => {
                let Some(line) = line? else {out=false;continue};
                if duration <= 0. {
                    continue;
                }
                if let Some((key, value)) = line.split_once('=') {
                    let value = value.trim();
                    match key {
                        "frame" | "fps" | "stream_0_0_q" | "bitrate" | "total_size"
                        | "dup_frames" | "drop_frames" | "speed" => {
                            if value != "N/A" && !value.is_empty() && value.len() <= 64 {
                                metrics.insert(key.to_owned(), value.to_owned());
                            }
                        }
                        "out_time_us" => {
                            if let Ok(us) = value.parse::<f64>() {
                                progress = (100. * us / 1e6 / duration).clamp(0., 100.);
                            }
                        }
                        "progress" => monitor.report.send_modify(|r| {
                            r.progress = progress;
                            r.detail = if r.phase == "audio" { "Extracting audio" } else { "Encoding video" }.into();
                            r.metrics = std::mem::take(&mut metrics);
                        }),
                        _ => {}
                    }
                }
            }
            line = stderr.next_line(), if err => {
                let Some(line)=line? else {err=false;continue};
                if line.contains("progress") && monitor.report.borrow().phase == "whisper" {
                    if let Some((_,pct))=line.rsplit_once('=') {
                        if let Ok(pct)=pct.trim().trim_end_matches('%').trim().parse::<f64>() {
                            monitor.update(pct, "Transcribing audio");
                        }
                    }
                }
                if tail.len()>3000 {tail.clear();}
                tail.push_str(&line);
                tail.push('\n');
            }
        }
    }
    let status = child.wait().await?;
    ensure!(status.success(), "{status}: {tail}");
    Ok(())
}

async fn video(job: &Value, monitor: &Monitor, target: &str, whisper: bool) -> Result<()> {
    let files = job["input"].as_array().context("Missing inputs")?;
    let args = &job["args"];
    let settings = &job["settings"];
    let mut cmd = ffmpeg();
    let mut graph = String::new();
    let mut streams = String::new();
    let mut duration = 0.;
    for (i, file) in files.iter().enumerate() {
        cmd.args(["-i", text(file, "path")?]);
        let seconds = file["duration"].as_f64().context("Missing duration")?;
        duration += seconds;
        if file["audio_bit_rate"] == 0 {
            graph += &format!("anullsrc=r=48000:cl=stereo:d={seconds}[a{i}];");
        } else {
            graph+=&format!("[{i}:a:0]aformat=sample_rates=48000:channel_layouts=stereo,aresample=async=1:first_pts=0[a{i}];");
        }
        if !whisper {
            streams += &format!("[{i}:v:0]");
        }
        streams += &format!("[a{i}]");
    }
    let start = args["trim_start"].as_f64().context("Missing start")?;
    duration -= start + args["trim_end"].as_f64().context("Missing end")?;
    ensure!(duration > 0., "No media left after trimming");
    graph += &format!(
        "{streams}concat=n={}:v={}:a=1",
        files.len(),
        u8::from(!whisper)
    );
    if whisper {
        graph += "[audio]";
    } else {
        graph += &format!("[v][audio];[v]{}[video]", filter(args)?);
    }
    cmd.args(["-filter_complex", &graph]);
    if !whisper {
        cmd.args(["-map", "[video]"]);
    }
    cmd.args([
        "-map",
        "[audio]",
        "-ss",
        &start.to_string(),
        "-t",
        &duration.to_string(),
    ]);
    if whisper {
        let dir = tempfile::tempdir()?;
        let audio = dir.path().join("speech.wav");
        cmd.args(["-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le"])
            .arg(&audio);
        monitor.update(0., "Extracting audio");
        run(&mut cmd, monitor, duration).await?;
        monitor.report.send_modify(|r| {
            r.audio_seconds = r.elapsed();
            r.phase = "whisper".into();
            r.detail = "Transcribing audio".into();
            r.metrics.clear();
            r.started = tokio::time::Instant::now();
            r.progress = 0.;
        });
        return transcribe(job, monitor, &audio, target).await;
    }
    let rate = args["video_br"].as_u64().context("Missing bitrate")?.min(
        (settings["max_bitrate_mb"]
            .as_f64()
            .context("Missing bitrate limit")?
            * 1e6) as u64,
    );
    let mut params = "rc=1".to_string();
    for key in [
        "overshoot_pct",
        "undershoot_pct",
        "minsection_pct",
        "maxsection_pct",
        "lookahead",
    ] {
        params += &format!(":{}={}", key.replace('_', "-"), settings[key]);
    }
    params += &format!(
        ":keyint={}:scd={}",
        text(settings, "keyint")?,
        u8::from(settings["scd"] == true)
    );
    let audio_rate = args["audio_br"]
        .as_u64()
        .context("Missing audio rate")?
        .max(128000);
    cmd.args([
        "-c:v",
        "libsvtav1",
        "-b:v",
        &rate.to_string(),
        "-preset",
        &settings["preset"].to_string(),
        "-svtav1-params",
        &params,
        "-c:a",
        "aac",
        "-b:a",
        &audio_rate.to_string(),
        "-movflags",
        "+faststart",
        target,
    ]);
    run(&mut cmd, monitor, duration).await
}

async fn transcribe(job: &Value, monitor: &Monitor, audio: &Path, target: &str) -> Result<()> {
    let config = &job["config"];
    let options = &job["translator"];
    let lang = text(&job["args"], "subtitle")?.split('-').next().unwrap();
    let mut cmd = Command::new("whisper-cli");
    cmd.args([
        "-m",
        text(config, "asr_model")?,
        "-pp",
        "-osrt",
        "-sow",
        "-l",
        lang,
        "-of",
        target.strip_suffix(".srt").context("Expected SRT")?,
        "-f",
    ])
    .arg(audio);
    for (flag, key) in [
        ("-tp", "voice_temperature"),
        ("-ml", "max_length_segment"),
        ("-nth", "no_speech_threshold"),
        ("-et", "entropy_thold"),
        ("-lpt", "logprob_thold"),
        ("-mc", "max_context"),
    ] {
        cmd.arg(flag).arg(options[key].to_string());
    }
    match text(config, "whisper_device")? {
        "cpu" => {
            cmd.arg("-ng");
        }
        "npu" => {
            cmd.args(["-ng", "-oved", "NPU"]);
        }
        "gpu" => {}
        other => bail!("Unsupported Whisper device: {other}"),
    }
    if options["suppress_nst"] == true {
        cmd.arg("-sns");
    }
    if options["no_fallback"] == true {
        cmd.arg("-nf");
    }
    let vad = text(config, "vad_model")?;
    if !vad.is_empty() {
        cmd.args([
            "--vad",
            "-vm",
            vad,
            "-vmsd",
            &options["voice_speech_duration"].to_string(),
            "-vsd",
            &options["voice_minimum_silence_duration"].to_string(),
            "-vt",
            &options["voice_threshold"].to_string(),
        ]);
    }
    monitor.update(0., "Transcribing audio");
    run(&mut cmd, monitor, 0.).await
}

// A cancelled spawn_blocking task can outlive its async owner. Keep the exclusive
// permit inside the closure until the model has been unloaded, even on reconnect.
static EXECUTION: tokio::sync::RwLock<()> = tokio::sync::RwLock::const_new(());

type Translation = (Value, Monitor, oneshot::Sender<Result<()>>);
pub type Batch = mpsc::Sender<Translation>;

pub fn start_batch() -> Batch {
    let (sender, mut tasks) = mpsc::channel::<Translation>(1);
    // Keep the opaque native handle on a single blocking thread. Closing the
    // channel drops the model before releasing the worker back to media.
    tokio::task::spawn_blocking(move || {
        let _exclusive = EXECUTION.blocking_write();
        let mut model = None;
        while let Some((job, monitor, reply)) = tasks.blocking_recv() {
            let result = svt_inference::translate(
                &mut model,
                &job,
                &monitor.cancelled,
                |percent, detail| monitor.update(percent, detail),
            );
            let _ = reply.send(result);
        }
    });
    sender
}

pub async fn execute(job: Value, monitor: &Monitor) -> Result<()> {
    let targets = job["targets"].as_array().context("Missing output paths")?;
    let target = targets
        .first()
        .and_then(Value::as_str)
        .context("Missing output")?;
    let kind = text(&job, "kind")?;
    let _media = EXECUTION.read().await;
    match kind {
        "video" | "whisper" => video(&job, monitor, target, kind == "whisper").await,
        "photo" => {
            let files = job["input"].as_array().context("Missing photos")?;
            ensure!(files.len() == targets.len(), "Invalid photo targets");
            let mut photo_seconds = Vec::with_capacity(files.len());
            let mut completed_seconds = 0.;
            for (i, file) in files.iter().enumerate() {
                let mut cmd = ffmpeg();
                cmd.args([
                    "-i",
                    text(file, "path")?,
                    "-frames:v",
                    "1",
                    "-vf",
                    &filter(file)?,
                    "-c:v",
                    "libsvtav1",
                    "-preset",
                    &job["args"]["cpu_used"].to_string(),
                    "-crf",
                    &job["args"]["crf"].to_string(),
                    "-svtav1-params",
                    "avif=1",
                    targets[i].as_str().context("Missing AVIF path")?,
                ]);
                monitor.report.send_modify(|r| {
                    r.progress = i as f64 * 100. / files.len() as f64;
                    r.seconds = completed_seconds;
                    r.detail = format!("Photo {} of {}", i + 1, files.len());
                });
                let start = monitor.report.borrow().elapsed();
                run(&mut cmd, monitor, 0.).await?;
                let elapsed = monitor.report.borrow().elapsed() - start;
                completed_seconds += elapsed;
                photo_seconds.push(elapsed);
            }
            monitor
                .report
                .send_modify(|r| r.photo_seconds = photo_seconds);
            Ok(())
        }
        other => bail!("Unknown task {other}"),
    }
}
