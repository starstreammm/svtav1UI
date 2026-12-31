use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    env,
    fs::File,
    io::{self, Read, Write},
    path::{Component, Path, PathBuf},
};
use sysinfo::System;
use tokio::{
    process::Command,
    time::{timeout, Duration},
};

pub fn mapping_challenges(paths: &[PathBuf], id: &str) -> Result<()> {
    let mut files = Vec::new();
    #[cfg(any(target_os = "macos", windows))]
    let mut resolver = crate::shared_path::Resolver::default();
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    for path in paths {
        ensure!(
            std::time::Instant::now() < deadline,
            "Mapping check timed out"
        );
        let suffix = path
            .file_name()
            .and_then(|name| name.to_str())
            .and_then(|name| name.strip_prefix(".svt-map-"))
            .context("Invalid mapping challenge filename")?;
        ensure!(
            path.is_absolute()
                && !path.components().any(|part| part == Component::ParentDir)
                && suffix.len() == 32
                && suffix.bytes().all(|byte| byte.is_ascii_hexdigit()),
            "Invalid mapping challenge path: {}",
            path.display()
        );
        #[cfg(any(target_os = "macos", windows))]
        let path = &resolver
            .target(path)
            .with_context(|| format!("Cannot resolve {}", path.display()))?;
        let mut file =
            File::create_new(path).with_context(|| format!("Cannot create {}", path.display()))?;
        files.push(tempfile::TempPath::try_from_path(path)?);
        file.write_all(id.as_bytes())
            .with_context(|| format!("Cannot write {}", path.display()))?;
    }
    // The manager removes verified files. Expire leftovers on wrong mounts or lost replies.
    let token = id.as_bytes().to_vec();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(4)).await;
        tokio::task::spawn_blocking(move || {
            for mut file in files {
                file.disable_cleanup(true);
                if let Err(error) = remove_challenge(&file, &token) {
                    if error.kind() != io::ErrorKind::NotFound {
                        log::debug!(
                            "Cannot remove mapping challenge {}: {error}",
                            file.display()
                        );
                    }
                }
            }
        });
    });
    Ok(())
}

fn remove_challenge(path: &Path, token: &[u8]) -> io::Result<()> {
    if path.symlink_metadata()?.is_file() {
        let mut contents = Vec::new();
        File::open(path)?
            .take(token.len() as u64 + 1)
            .read_to_end(&mut contents)?;
        if contents == token {
            std::fs::remove_file(path)?;
        }
    }
    Ok(())
}

pub fn list_models(path: &str) -> Result<(Vec<String>, Vec<String>)> {
    let mut dirs = Vec::new();
    let mut files = Vec::new();
    #[cfg(windows)]
    if path == "/" {
        for drive in 'A'..='Z' {
            if Path::new(&format!("{drive}:/")).is_dir() {
                dirs.push(format!("{drive}:"));
            }
        }
        return Ok((dirs, files));
    }
    let path = Path::new(path);
    ensure!(path.is_absolute(), "Choose an absolute directory path");
    #[cfg(windows)]
    ensure!(
        matches!(path.components().next(), Some(std::path::Component::Prefix(p))
            if matches!(p.kind(), std::path::Prefix::Disk(_))),
        "Choose a local drive"
    );
    // Keep the listing well within the heartbeat's gRPC message limit.
    let mut size = 0;
    for entry in std::fs::read_dir(path)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        let item = entry.path();
        let names = if item.is_dir() {
            &mut dirs
        } else if item
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("bin") || ext.eq_ignore_ascii_case("gguf"))
            && item.is_file()
        {
            &mut files
        } else {
            continue;
        };
        size += name.len() + 3;
        ensure!(
            size <= 256 * 1024,
            "Too many entries; enter a more specific path"
        );
        names.push(name);
    }
    Ok((dirs, files))
}

async fn inspect(program: &str, args: &[&str]) -> String {
    match timeout(
        Duration::from_secs(10),
        Command::new(program).args(args).kill_on_drop(true).output(),
    )
    .await
    {
        Ok(Ok(output)) => {
            let text = [output.stdout, output.stderr].concat();
            String::from_utf8_lossy(&text)
                .trim()
                .chars()
                .take(32768)
                .collect()
        }
        Ok(Err(e)) => format!("Unavailable: {e}"),
        Err(_) => "Probe timed out".into(),
    }
}

async fn gpu_info() -> String {
    if cfg!(target_os = "macos") {
        inspect("system_profiler", &["SPDisplaysDataType"]).await
    } else if cfg!(windows) {
        inspect(
            "powershell",
            &[
                "-NoProfile",
                "-Command",
                "Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion",
            ],
        )
        .await
    } else {
        let nvidia = inspect("nvidia-smi", &["-L"]).await;
        if nvidia.contains("GPU 0:") {
            return nvidia;
        }
        inspect("lspci", &[])
            .await
            .lines()
            .filter(|s| {
                s.contains("VGA") || s.contains("3D controller") || s.contains("Display controller")
            })
            .collect::<Vec<_>>()
            .join("\n")
    }
}

async fn memory_info() -> String {
    if cfg!(target_os = "macos") {
        inspect("system_profiler", &["SPMemoryDataType"]).await
    } else if cfg!(windows) {
        inspect("powershell", &["-NoProfile", "-Command",
            "Get-CimInstance Win32_PhysicalMemory | Select-Object Manufacturer,PartNumber,Capacity,Speed"]).await
    } else {
        inspect("lshw", &["-short", "-class", "memory"]).await
    }
}

fn executable(name: &str) -> Option<PathBuf> {
    let file = format!("{name}{}", env::consts::EXE_SUFFIX);
    env::split_paths(&env::var_os("PATH")?)
        .map(|dir| dir.join(&file))
        .find(|path| path.is_file())
}

pub fn presence() -> Result<Value> {
    let plugins: Vec<_> = svt_inference::plugin_files()?
        .map(|(name, _)| name)
        .collect();
    Ok(json!({
        "ffmpeg": executable("ffmpeg").is_some(),
        "whisper": executable("whisper-cli").is_some(),
        "llm": plugins,
    }))
}

pub fn system() -> System {
    let mut system = System::new();
    system.refresh_cpu_usage();
    system.refresh_memory();
    system
}

async fn benchmark() -> f64 {
    let start = tokio::time::Instant::now();
    let result = timeout(
        Duration::from_secs(12),
        Command::new("ffmpeg")
            .args([
                "-nostdin",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=640x360:rate=30",
                "-frames:v",
                "60",
                "-c:v",
                "libsvtav1",
                "-preset",
                "8",
                "-f",
                "null",
                "-",
            ])
            .kill_on_drop(true)
            .output(),
    )
    .await;
    match result {
        Ok(Ok(output)) if output.status.success() => start.elapsed().as_secs_f64(),
        _ => {
            log::debug!("SVT benchmark unavailable; manager will use unknown cold-start duration");
            0.
        }
    }
}

fn whisper_files() -> (Option<PathBuf>, String) {
    let mut components = String::new();
    let binary = executable("whisper-cli");
    if let Some(parent) = binary.as_deref().and_then(Path::parent) {
        for dir in [parent.to_path_buf(), parent.join("../lib")] {
            let Ok(entries) = std::fs::read_dir(dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if name.contains("ggml") || name.contains("whisper") {
                    components.push('\n');
                    components.push_str(&name);
                }
            }
        }
    }
    (binary, components)
}

pub async fn inventory(system: &System) -> Result<Value> {
    log::debug!("Discovering hardware, FFmpeg, Whisper and inference plugins");
    let (ffmpeg, encoders, whisper, help, gpu, memory_info, files, plugins) = tokio::join!(
        inspect("ffmpeg", &["-version"]),
        inspect("ffmpeg", &["-hide_banner", "-encoders"]),
        inspect("whisper-cli", &["--version"]),
        inspect("whisper-cli", &["--help"]),
        gpu_info(),
        memory_info(),
        tokio::task::spawn_blocking(whisper_files),
        tokio::task::spawn_blocking(svt_inference::discover),
    );
    let plugins = plugins??;
    let (binary, mut components) = files?;
    if let Some(path) = binary {
        let binary = path.to_string_lossy();
        if cfg!(target_os = "macos") {
            components.insert_str(0, &inspect("otool", &["-L", &binary]).await);
        } else if cfg!(target_os = "linux") {
            components.insert_str(0, &inspect("ldd", &[&binary]).await);
        }
    }
    let build = format!("{components} {whisper} {help}").to_lowercase();
    let has_gpu = (gpu.contains("Metal") && build.contains("metal"))
        || (gpu.contains("NVIDIA") && build.contains("cuda"))
        || (gpu.contains("AMD") && (build.contains("hip") || build.contains("rocm")))
        || (build.contains("vulkan") && !gpu.is_empty() && !gpu.contains("Unavailable"));
    let has_whisper = ffmpeg.contains("ffmpeg version") && help.contains("--output-srt");
    let seconds = if encoders.contains("libsvtav1") {
        benchmark().await
    } else {
        0.
    };
    let npu = help.contains("-oved") && build.contains("openvino");
    log::debug!(
        "Inventory: SVT-AV1={}, benchmark={seconds:.2}s, Whisper={has_whisper}, plugins={}",
        encoders.contains("libsvtav1"),
        plugins.len()
    );
    Ok(json!({
        "name":System::host_name().unwrap_or_else(|| "Worker".into()),
        "os":System::long_os_version().unwrap_or_default(),
        "cpu":system.cpus().first().map(|cpu|cpu.brand()).unwrap_or_default(),
        "cores":system.cpus().len(), "memory":system.total_memory(), "gpu":gpu, "memory_info":memory_info,
        "tools":{"FFmpeg":ffmpeg,"Encoders":encoders,"Whisper":whisper,"Whisper build":components,"Whisper options":help},
        "benchmark_seconds": seconds, "whisper_npu": has_whisper && npu,
        "ffmpeg":encoders.contains("libsvtav1"),"whisper":has_whisper,
        "whisper_gpu":has_whisper && help.contains("--no-gpu") && has_gpu, "plugins":plugins
    }))
}
