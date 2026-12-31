//! Runtime plugin host. Only libraries installed locally can be selected by the manager.
use anyhow::{bail, ensure, Context, Result};
use libloading::{library_filename, Library};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    env,
    ffi::{c_char, c_void, CStr, CString},
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        LazyLock, Mutex,
    },
    time::{Duration, Instant},
};

type Handle = *mut c_void;
type Emit = unsafe extern "C" fn(Handle, *const u8, usize) -> i32;

struct Plugin {
    _library: Library,
    info: String,
    create: unsafe extern "C" fn() -> Handle,
    load: unsafe extern "C" fn(Handle, *const c_char) -> i32,
    configure: unsafe extern "C" fn(Handle, u32, f32) -> i32,
    generate: unsafe extern "C" fn(Handle, *const c_char, Emit, Handle) -> i32,
    cancel: unsafe extern "C" fn(Handle),
    error: unsafe extern "C" fn(Handle) -> *const c_char,
    unload: unsafe extern "C" fn(Handle),
}

// Swift metadata and native thread pools can outlive a model. Never dlclose a live plugin.
static PLUGINS: LazyLock<Mutex<HashMap<String, &'static Plugin>>> = LazyLock::new(Default::default);

impl Plugin {
    unsafe fn open(path: &Path) -> Result<Self> {
        let lib = Library::new(path)?;
        let abi = lib.get::<unsafe extern "C" fn() -> u32>(b"svt_abi")?;
        ensure!(abi() == 1, "Unsupported plugin ABI");
        let info = lib.get::<unsafe extern "C" fn() -> *const c_char>(b"svt_info")?;
        Ok(Self {
            info: CStr::from_ptr(info()).to_str()?.to_owned(),
            create: *lib.get(b"svt_create")?,
            load: *lib.get(b"svt_load")?,
            configure: *lib.get(b"svt_configure")?,
            generate: *lib.get(b"svt_generate")?,
            cancel: *lib.get(b"svt_cancel")?,
            error: *lib.get(b"svt_error")?,
            unload: *lib.get(b"svt_unload")?,
            _library: lib,
        })
    }
}

pub fn plugin_files() -> Result<impl Iterator<Item = (&'static str, PathBuf)>> {
    let worker = env::current_exe()?;
    Ok(["llama", "mlx"].into_iter().filter_map(move |name| {
        let path = worker.with_file_name(library_filename(format!("svt_{name}")));
        path.is_file().then_some((name, path))
    }))
}

pub fn discover() -> Result<HashMap<String, String>> {
    let files = plugin_files()?;
    let mut found = HashMap::new();
    let mut plugins = PLUGINS.lock().unwrap();
    for (name, path) in files {
        if !plugins.contains_key(name) {
            match unsafe { Plugin::open(&path) } {
                Ok(plugin) => {
                    plugins.insert(name.to_owned(), Box::leak(Box::new(plugin)));
                }
                Err(error) => {
                    eprintln!("Cannot load {}: {error}", path.display());
                    continue;
                }
            }
        }
        found.insert(name.to_owned(), plugins[name].info.clone());
    }
    Ok(found)
}

pub struct Model {
    plugin: &'static Plugin,
    handle: Handle,
    path: CString,
}

impl Drop for Model {
    fn drop(&mut self) {
        unsafe { (self.plugin.unload)(self.handle) }
    }
}

impl Model {
    fn check(&self, status: i32) -> Result<()> {
        if status != 0 {
            let error = unsafe { CStr::from_ptr((self.plugin.error)(self.handle)) };
            bail!("{}", error.to_string_lossy());
        }
        Ok(())
    }

    fn generate(
        &self,
        messages: &[Value],
        cancelled: &AtomicBool,
        preview: &(dyn Fn(&str) + Sync),
    ) -> Result<String> {
        struct Stream<'a> {
            model: &'a Model,
            cancelled: &'a AtomicBool,
            bytes: Vec<u8>,
            preview: &'a (dyn Fn(&str) + Sync),
            last_preview: Instant,
        }
        unsafe extern "C" fn emit(ctx: Handle, bytes: *const u8, count: usize) -> i32 {
            let stream = &mut *ctx.cast::<Stream<'_>>();
            if stream.cancelled.load(Ordering::Acquire) {
                (stream.model.plugin.cancel)(stream.model.handle);
                return 0;
            }
            if count > 0 {
                stream
                    .bytes
                    .extend_from_slice(std::slice::from_raw_parts(bytes, count));
                // Token pieces may split a UTF-8 character. Never show a partial one.
                if stream.last_preview.elapsed() >= Duration::from_millis(200) {
                    if let Ok(output) = std::str::from_utf8(&stream.bytes) {
                        (stream.preview)(output);
                        stream.last_preview = Instant::now();
                    }
                }
            }
            1
        }
        let prompt = CString::new(serde_json::to_vec(messages)?)?;
        let mut stream = Stream {
            model: self,
            cancelled,
            bytes: Vec::new(),
            preview,
            last_preview: Instant::now(),
        };
        self.check(unsafe {
            (self.plugin.generate)(
                self.handle,
                prompt.as_ptr(),
                emit,
                (&mut stream as *mut Stream).cast(),
            )
        })?;
        Ok(String::from_utf8(stream.bytes)?)
    }
}

pub fn translate(
    cached: &mut Option<Model>,
    job: &Value,
    cancelled: &AtomicBool,
    before_load: impl FnOnce() -> Result<()>,
    progress: impl Fn(f64, String),
    dialogue: impl Fn(&str, &str) + Sync,
) -> Result<()> {
    let config = &job["config"];
    let settings = &job["translator"];
    let backend = config["backend"].as_str().context("No backend")?;
    let plugin = *PLUGINS
        .lock()
        .unwrap()
        .get(backend)
        .context("Plugin not installed")?;
    let path = CString::new(config["llm_model"].as_str().context("Missing model path")?)?;
    let limit = settings["max_input"]
        .as_u64()
        .context("Missing input limit")? as usize;
    let retry = settings["retry"]
        .as_u64()
        .context("Missing cue retry limit")?;
    let tokens = settings["max_tokens"]
        .as_u64()
        .context("Missing token limit")? as u32;
    let temperature = settings["temperature"]
        .as_f64()
        .context("Missing temperature")? as f32;
    let input = fs::read_to_string(job["input"].as_str().context("Missing subtitle")?)?
        .replace("\r\n", "\n");
    let mut cues = Vec::new();
    for block in input
        .trim_start_matches('\u{feff}')
        .trim()
        .split("\n\n")
        .filter(|s| !s.trim().is_empty())
    {
        let mut fields = block.trim().splitn(3, '\n');
        let index = fields.next().context("Missing index")?;
        let timing = fields
            .next()
            .filter(|s| s.contains("-->"))
            .context("Invalid SRT timestamp")?;
        let body = fields
            .next()
            .context("Missing subtitle text")?
            .replace('\n', " ");
        cues.push((index, timing, body));
    }
    ensure!(!cues.is_empty(), "Empty subtitle");
    ensure!(!cancelled.load(Ordering::Acquire), "Cancelled");
    // Drop a different model before allocating its replacement. Only successful
    // generation returns the handle to the batch; errors unwind through Drop.
    let model = match cached
        .take()
        .filter(|m| std::ptr::eq(m.plugin, plugin) && m.path == path)
    {
        Some(model) => model,
        None => {
            let handle = unsafe { (plugin.create)() };
            ensure!(!handle.is_null(), "Plugin initialization failed");
            let model = Model {
                plugin,
                handle,
                path,
            };
            progress(0., format!("Loading {backend}"));
            before_load()?;
            model.check(unsafe { (plugin.load)(handle, model.path.as_ptr()) })?;
            model
        }
    };
    model.check(unsafe { (plugin.configure)(model.handle, tokens, temperature) })?;
    let prompt = settings["prompt"].as_array().context("Missing prompt")?;
    let source = job["args"]["original"]
        .as_str()
        .context("Missing source language")?;
    let target = job["args"]["destination"]
        .as_str()
        .context("Missing target language")?;
    let instruction = format!("Translate from {source} to {target}:\n");
    let request = |lines: &[String]| -> Result<HashMap<String, String>> {
        ensure!(!cancelled.load(Ordering::Acquire), "Cancelled");
        let mut messages = prompt.clone();
        let content = format!("{instruction}{}", lines.join("\n"));
        messages.push(json!({"role":"user","content":content}));
        dialogue(&content, "");
        let answer = model.generate(&messages, cancelled, &|output| dialogue(&content, output))?;
        dialogue(&content, &answer);
        let mut results = HashMap::new();
        for line in answer.lines() {
            if let Some((tag, text)) = line.trim().split_once(char::is_whitespace) {
                results
                    .entry(tag.to_owned())
                    .or_insert_with(|| text.trim_start().to_owned());
            }
        }
        Ok(results)
    };
    progress(0., format!("Translating {} cues", cues.len()));
    let mut start = 0;
    let mut output = String::new();
    while start < cues.len() {
        let mut lines = Vec::new();
        let mut length = 0;
        for (index, (_, _, body)) in cues.iter().enumerate().skip(start) {
            let line = format!("[{}] {body}", index + 1);
            let size = line.chars().count();
            if !lines.is_empty() && length + size > limit {
                break;
            }
            lines.push(line);
            length += size + 1;
        }
        let mut results = request(&lines)?;
        for line in &lines {
            let tag = format!("[{}]", start + 1);
            let mut text = results.remove(&tag);
            for _ in 0..retry {
                if text.is_some() {
                    break;
                }
                text = request(std::slice::from_ref(line))?.remove(&tag);
            }
            if let Some(text) = text {
                let (index, timing, _) = &cues[start];
                output += &format!("{index}\n{timing}\n{text}\n\n");
            }
            start += 1;
        }
        progress(
            100. * start as f64 / cues.len() as f64,
            format!("{start} / {} cues", cues.len()),
        );
    }
    ensure!(!cancelled.load(Ordering::Acquire), "Cancelled");
    ensure!(!output.is_empty(), "No subtitle cues were translated");
    fs::File::create_new(
        job["targets"][0]
            .as_str()
            .context("Missing SRT destination")?,
    )?
    .write_all(output.as_bytes())?;
    *cached = Some(model);
    Ok(())
}
