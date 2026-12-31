use anyhow::{bail, ensure, Context, Result};
use llama_cpp_2::{
    context::params::LlamaContextParams,
    llama_backend::LlamaBackend,
    llama_batch::LlamaBatch,
    model::{params::LlamaModelParams, LlamaChatMessage, LlamaModel},
    sampling::LlamaSampler,
    token::LlamaToken,
};
use minijinja::{context, Environment, Error, ErrorKind};
use serde_json::Value;
use std::{
    ffi::{c_char, c_void, CStr, CString},
    num::NonZeroU32,
    panic::{catch_unwind, AssertUnwindSafe},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};

type Emit = unsafe extern "C" fn(*mut c_void, *const u8, usize) -> i32;

#[derive(Default)]
struct State {
    model: Option<LlamaModel>,
    backend: Option<LlamaBackend>,
    tokens: u32,
    temperature: f32,
    error: CString,
}
#[derive(Default)]
pub struct Handle {
    state: Mutex<State>,
    cancelled: AtomicBool,
}

impl Handle {
    fn call(&self, f: impl FnOnce(&mut State) -> Result<()>) -> i32 {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let message = match catch_unwind(AssertUnwindSafe(|| f(&mut state))) {
            Ok(Ok(())) => return 0,
            Ok(Err(error)) => format!("{error:#}"),
            Err(_) => "llama.cpp bridge panicked".into(),
        };
        state.error = CString::new(message.replace('\0', " ")).unwrap();
        -1
    }
}

#[no_mangle]
pub extern "C" fn svt_abi() -> u32 {
    1
}

#[no_mangle]
pub extern "C" fn svt_info() -> *const c_char {
    c"llama.cpp · llama-cpp-2 0.1.161 · GGUF · chat templates · ABI 1".as_ptr()
}

#[no_mangle]
pub extern "C" fn svt_create() -> *mut Handle {
    Box::into_raw(Box::new(Handle::default()))
}

#[no_mangle]
pub unsafe extern "C" fn svt_load(handle: &Handle, path: *const c_char) -> i32 {
    handle.call(|state| {
        let path = CStr::from_ptr(path).to_str()?;
        ensure!(
            std::path::Path::new(path).is_file(),
            "Missing GGUF model: {path}"
        );
        if state.backend.is_none() {
            state.backend = Some(LlamaBackend::init()?);
        }
        state.model = Some(LlamaModel::load_from_file(
            state.backend.as_ref().unwrap(),
            path,
            &LlamaModelParams::default(),
        )?);
        Ok(())
    })
}

#[no_mangle]
pub extern "C" fn svt_configure(handle: &Handle, tokens: u32, temperature: f32) -> i32 {
    handle.call(|state| {
        ensure!(
            (1..=32000).contains(&tokens) && (0.0..=2.0).contains(&temperature),
            "Invalid generation parameters"
        );
        state.temperature = temperature;
        state.tokens = tokens;
        Ok(())
    })
}

// llama_chat_apply_template recognizes built-in formats but cannot pass Jinja variables.
fn render_without_thinking(
    model: &LlamaModel,
    template: &str,
    messages: &[Value],
) -> Result<String> {
    let vocab = model.vocab();
    let special = |token: LlamaToken| {
        if token.0 < 0 {
            return Ok(String::new());
        }
        String::from_utf8(vocab.token_to_piece(token, true, None))
    };
    let mut env = Environment::new();
    env.set_trim_blocks(true);
    env.set_lstrip_blocks(true);
    env.set_fuel(Some(1_000_000));
    env.set_unknown_method_callback(minijinja_contrib::pycompat::unknown_method_callback);
    env.add_function("raise_exception", |message: String| {
        Err::<(), _>(Error::new(ErrorKind::InvalidOperation, message))
    });
    let bos_token = special(vocab.bos())?;
    let eos_token = special(vocab.eos())?;
    Ok(env.render_str(
        template,
        context! {
            messages, bos_token, eos_token,
            add_generation_prompt => true,
            enable_thinking => false,
        },
    )?)
}

#[no_mangle]
pub unsafe extern "C" fn svt_generate(
    handle: &Handle,
    prompt: *const c_char,
    emit: Emit,
    context: *mut c_void,
) -> i32 {
    handle.cancelled.store(false, Ordering::Release);
    handle.call(|state| {
        let model = state.model.as_ref().context("Load a model first")?;
        let messages: Vec<Value> = serde_json::from_slice(CStr::from_ptr(prompt).to_bytes())?;
        let mut chat = Vec::new();
        for msg in &messages {
            chat.push(LlamaChatMessage::new(
                msg["role"].as_str().context("Missing role")?.into(),
                msg["content"].as_str().context("Missing content")?.into(),
            )?);
        }
        let template = model.chat_template(None)?;
        let source = template.to_str()?;
        let formatted = if source.contains("enable_thinking") {
            render_without_thinking(model, source, &messages)?
        } else {
            model.apply_chat_template(&template, &chat, true)?
        };
        let vocab = model.vocab();
        let tokens = vocab.tokenize(formatted.as_bytes(), false, true);
        let size = model.n_ctx_train().min(tokens.len() as u32 + state.tokens);
        ensure!(
            !tokens.is_empty() && tokens.len() < size as usize,
            "Prompt exceeds context or no output tokens configured"
        );
        let params = LlamaContextParams::default()
            .with_n_ctx(NonZeroU32::new(size))
            .with_n_batch(512);
        let mut ctx = model.new_context(state.backend.as_ref().unwrap(), params)?;
        let mut batch = LlamaBatch::new(512, 1);
        let mut position = 0;
        for chunk in tokens.chunks(512) {
            ensure!(!handle.cancelled.load(Ordering::Acquire), "Cancelled");
            batch.clear();
            for token in chunk {
                batch.add(
                    *token,
                    position,
                    &[0],
                    position as usize + 1 == tokens.len(),
                )?;
                position += 1;
            }
            ctx.decode(&mut batch)?;
        }
        let mut sampler = if state.temperature == 0. {
            LlamaSampler::greedy()
        } else {
            LlamaSampler::chain_simple([
                LlamaSampler::temp(state.temperature),
                LlamaSampler::dist(u32::MAX),
            ])
        };
        while position < size as i32 {
            ensure!(!handle.cancelled.load(Ordering::Acquire), "Cancelled");
            let token = sampler.sample(&ctx, batch.n_tokens() - 1);
            if vocab.is_eog(token) {
                return Ok(());
            }
            let bytes = vocab.token_to_piece(token, false, None);
            if emit(context, bytes.as_ptr(), bytes.len()) == 0 {
                bail!("Cancelled");
            }
            batch.clear();
            batch.add(token, position, &[0], true)?;
            ctx.decode(&mut batch)?;
            position += 1;
        }
        bail!("Generation exceeded the token limit")
    })
}

#[no_mangle]
pub extern "C" fn svt_cancel(handle: &Handle) {
    handle.cancelled.store(true, Ordering::Release);
}

#[no_mangle]
pub extern "C" fn svt_error(handle: &Handle) -> *const c_char {
    handle
        .state
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .error
        .as_ptr()
}

#[no_mangle]
pub unsafe extern "C" fn svt_unload(handle: *mut Handle) {
    drop(Box::from_raw(handle));
}
