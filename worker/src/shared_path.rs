//! Shared mounts can expose different Unicode spellings on the manager and worker.
use anyhow::{ensure, Context, Result};
use serde_json::{to_value, Value};
use std::{
    collections::HashMap,
    io::ErrorKind,
    path::{Path, PathBuf},
};
use unicode_normalization::UnicodeNormalization;

fn missing(path: &Path) -> std::io::Result<bool> {
    match path.symlink_metadata() {
        Ok(_) => Ok(false),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(true),
        Err(error) => Err(error),
    }
}

// Compare canonical forms, but use the actual name returned by the filesystem.
fn equivalent(path: &Path) -> Result<PathBuf> {
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .context("Missing filename")?;
    let mut found = None;
    let parent = path.parent().context("Missing parent directory")?;
    for entry in parent.read_dir()? {
        let entry = entry?;
        let candidate = entry.file_name();
        if !candidate.to_str().is_some_and(|s| s.nfd().eq(name.nfd())) {
            continue;
        }
        ensure!(
            found.is_none(),
            "Ambiguous Unicode path: {}",
            path.display()
        );
        ensure!(
            !entry.file_type()?.is_symlink(),
            "Refusing Unicode fallback to a symlink: {}",
            path.display()
        );
        found = Some(entry.path());
    }
    found.with_context(|| format!("No such file or directory: {}", path.display()))
}

fn directory(path: &Path) -> Result<PathBuf> {
    // Find the closest existing ancestor, then retry each missing component
    // using its original spelling before scanning that directory.
    let mut dir = path;
    let mut parts = Vec::new();
    while !dir.as_os_str().as_encoded_bytes().is_ascii() && missing(dir)? {
        parts.push(dir.file_name().context("Missing directory name")?);
        dir = dir.parent().context("Missing parent directory")?;
    }
    let mut resolved = dir.to_owned();
    for part in parts.into_iter().rev() {
        resolved.push(part);
        if missing(&resolved)? {
            resolved = equivalent(&resolved)?;
        }
    }
    Ok(resolved)
}

#[derive(Default)]
pub struct Resolver {
    // A photo batch can reference the same directory thousands of times.
    directories: HashMap<PathBuf, PathBuf>,
}

impl Resolver {
    pub fn target(&mut self, path: &Path) -> Result<PathBuf> {
        let parent = path.parent().context("Missing parent directory")?;
        if !self.directories.contains_key(parent) {
            self.directories
                .insert(parent.to_owned(), directory(parent)?);
        }
        let dir = &self.directories[parent];
        if dir == parent {
            return Ok(path.to_owned());
        }
        Ok(dir.join(path.file_name().context("Missing filename")?))
    }

    pub fn input(&mut self, path: &Path) -> Result<PathBuf> {
        let resolved = self.target(path)?;
        let name = resolved.file_name().context("Missing input filename")?;
        if !name.as_encoded_bytes().is_ascii() && missing(&resolved)? {
            return equivalent(&resolved);
        }
        Ok(resolved)
    }
}

pub fn prepare(mut job: Value) -> Result<Value> {
    let mut resolver = Resolver::default();
    let mut input = |value: &mut Value| -> Result<()> {
        let path = value.as_str().context("Missing input path")?;
        let resolved = resolver
            .input(Path::new(path))
            .with_context(|| format!("Cannot resolve input {path}"))?;
        *value = to_value(resolved)?;
        Ok(())
    };
    let llm = job["kind"] == "llm";
    let inputs = job.get_mut("input").context("Missing inputs")?;
    if llm {
        input(inputs)?;
    } else {
        for file in inputs.as_array_mut().context("Expected an input list")? {
            input(file.get_mut("path").context("Missing input path")?)?;
        }
    }
    for value in job
        .get_mut("targets")
        .and_then(Value::as_array_mut)
        .context("Missing output paths")?
    {
        let path = value.as_str().context("Missing staging path")?;
        let resolved = resolver
            .target(Path::new(path))
            .with_context(|| format!("Cannot resolve staging path {path}"))?;
        *value = to_value(resolved)?;
    }
    Ok(job)
}
