use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::Mutex;

use crate::security::{sanitize_relative_path, validate_safe_id};

const MAX_OUTPUT_BYTES: usize = 256 * 1024;
const LRU_CACHE_CAPACITY: usize = 24;
const DEFAULT_BATCH_TIMEOUT_MS: u64 = 8_000;
const PROBE_TIMEOUT_MS: u64 = 1_500;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatus {
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRunRequest {
    pub run_id: Option<String>,
    pub language_id: String,
    pub filename: String,
    pub code: String,
    #[serde(default)]
    pub stdin: String,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionResult {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
    pub duration_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compile_time_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compile_warnings: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compile_error: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timed_out: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub missing_runtime: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_lines: Option<Vec<u32>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backend: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeDiagnostic {
    pub line: u32,
    pub col: u32,
    pub severity: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerOutputEvent {
    pub run_id: String,
    pub stream: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerExitEvent {
    pub run_id: String,
    pub result: ExecutionResult,
}

struct ActiveRun {
    stdin: Option<ChildStdin>,
    child: Arc<Mutex<Child>>,
    _temp_dir: Option<PathBuf>,
}

struct LruBinaryCache {
    dir: PathBuf,
    order: VecDeque<String>,
}

impl LruBinaryCache {
    fn new() -> Self {
        let dir = std::env::temp_dir().join("velora-bin-cache");
        let _ = std::fs::create_dir_all(&dir);
        Self {
            dir,
            order: VecDeque::with_capacity(LRU_CACHE_CAPACITY),
        }
    }

    fn cache_key(language_id: &str, compiler: &str, code: &str) -> String {
        let mut hasher = Sha256::new();
        hasher.update(b"v2-unbuf:");
        hasher.update(language_id.as_bytes());
        hasher.update(b":");
        hasher.update(compiler.as_bytes());
        hasher.update(b":");
        hasher.update(code.as_bytes());
        hex::encode(hasher.finalize())
    }

    fn binary_name(key: &str, ext: Option<&str>) -> String {
        match ext {
            Some(e) if !e.is_empty() => format!("{key}.{e}"),
            _ => {
                if cfg!(windows) {
                    format!("{key}.exe")
                } else {
                    key.to_string()
                }
            }
        }
    }

    fn get(&mut self, key: &str) -> Option<PathBuf> {
        self.get_with_ext(key, None)
    }

    fn get_with_ext(&mut self, key: &str, ext: Option<&str>) -> Option<PathBuf> {
        let entry_name = Self::binary_name(key, ext);
        let path = self.dir.join(&entry_name);
        if path.exists() {
            self.order.retain(|k| k != &entry_name);
            self.order.push_back(entry_name);
            Some(path)
        } else {
            self.order.retain(|k| k != &entry_name);
            None
        }
    }

    fn insert(&mut self, key: String, source_bin: &Path) -> Result<PathBuf, String> {
        self.insert_with_ext(key, None, source_bin)
    }

    fn insert_with_ext(
        &mut self,
        key: String,
        ext: Option<&str>,
        source_bin: &Path,
    ) -> Result<PathBuf, String> {
        std::fs::create_dir_all(&self.dir)
            .map_err(|e| format!("Failed to create binary cache dir: {e}"))?;
        while self.order.len() >= LRU_CACHE_CAPACITY {
            if let Some(evicted) = self.order.pop_front() {
                let evicted_path = self.dir.join(&evicted);
                let _ = std::fs::remove_file(evicted_path);
            }
        }
        let entry_name = Self::binary_name(&key, ext);
        let dest = self.dir.join(&entry_name);
        std::fs::copy(source_bin, &dest)
            .map_err(|e| format!("Failed to store compiled binary in cache: {e}"))?;
        self.order.retain(|k| k != &entry_name);
        self.order.push_back(entry_name);
        Ok(dest)
    }
}

pub struct RunnerManagerState {
    runtime_cache: Mutex<Option<HashMap<String, RuntimeStatus>>>,
    binary_cache: Mutex<LruBinaryCache>,
    active_runs: Mutex<HashMap<String, Arc<Mutex<ActiveRun>>>>,
}

impl Default for RunnerManagerState {
    fn default() -> Self {
        Self {
            runtime_cache: Mutex::new(None),
            binary_cache: Mutex::new(LruBinaryCache::new()),
            active_runs: Mutex::new(HashMap::new()),
        }
    }
}

async fn probe_command(cmd: &str, args: &[&str]) -> Option<String> {
    let mut command = Command::new(cmd);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let output = tokio::time::timeout(Duration::from_millis(PROBE_TIMEOUT_MS), command.output())
        .await
        .ok()?
        .ok()?;

    if !output.status.success() && output.stdout.is_empty() && output.stderr.is_empty() {
        return None;
    }

    let combined = if !output.stdout.is_empty() {
        String::from_utf8_lossy(&output.stdout).to_string()
    } else {
        String::from_utf8_lossy(&output.stderr).to_string()
    };

    let first_line = combined.lines().next().unwrap_or("").trim().to_string();
    if first_line.is_empty() {
        Some(cmd.to_string())
    } else {
        Some(first_line)
    }
}

async fn probe_first(candidates: &[(&str, &[&str])]) -> (Option<String>, RuntimeStatus) {
    for (cmd, args) in candidates {
        if let Some(version) = probe_command(cmd, args).await {
            return (
                Some((*cmd).to_string()),
                RuntimeStatus {
                    available: true,
                    version: Some(version),
                },
            );
        }
    }
    (
        None,
        RuntimeStatus {
            available: false,
            version: None,
        },
    )
}

async fn probe_all_runtimes() -> HashMap<String, RuntimeStatus> {
    let specs: Vec<(&str, Vec<(&str, Vec<&str>)>)> = vec![
        ("c", vec![("gcc", vec!["--version"]), ("clang", vec!["--version"])]),
        ("cpp", vec![("g++", vec!["--version"]), ("clang++", vec!["--version"])]),
        ("python", vec![("python3", vec!["--version"]), ("python", vec!["--version"])]),
        ("javascript", vec![("node", vec!["--version"])]),
        ("java", vec![("javac", vec!["-version"])]),
        ("go", vec![("go", vec!["version"])]),
        ("rust", vec![("rustc", vec!["--version"])]),
        ("bash", vec![("bash", vec!["--version"])]),
        ("php", vec![("php", vec!["--version"])]),
        ("ruby", vec![("ruby", vec!["--version"])]),
        ("perl", vec![("perl", vec!["-v"])]),
        ("lua", vec![("lua", vec!["-v"]), ("lua5.4", vec!["-v"])]),
        ("r", vec![("Rscript", vec!["--version"])]),
        ("csharp", vec![("mcs", vec!["--version"]), ("dotnet", vec!["--version"])]),
        ("kotlin", vec![("kotlinc", vec!["-version"])]),
        ("swift", vec![("swiftc", vec!["--version"]), ("swift", vec!["--version"])]),
        ("dart", vec![("dart", vec!["--version"])]),
        ("haskell", vec![("ghc", vec!["--version"])]),
        ("scala", vec![("scalac", vec!["-version"])]),
    ];

    let mut handles = Vec::with_capacity(specs.len());
    for (lang, candidates) in specs {
        handles.push(tokio::spawn(async move {
            let refs: Vec<(&str, &[&str])> = candidates
                .iter()
                .map(|(cmd, args)| (*cmd, args.as_slice()))
                .collect();
            let (_, status) = probe_first(&refs).await;
            (lang.to_string(), status)
        }));
    }

    let mut map = HashMap::new();
    for handle in handles {
        if let Ok((lang, status)) = handle.await {
            map.insert(lang, status);
        }
    }
    map
}

#[tauri::command]
pub async fn detect_runtimes(
    state: State<'_, RunnerManagerState>,
) -> Result<HashMap<String, RuntimeStatus>, String> {
    {
        let guard = state.runtime_cache.lock().await;
        if let Some(cached) = guard.as_ref() {
            return Ok(cached.clone());
        }
    }
    let probed = probe_all_runtimes().await;
    let mut guard = state.runtime_cache.lock().await;
    *guard = Some(probed.clone());
    Ok(probed)
}

#[tauri::command]
pub async fn refresh_runtimes(
    state: State<'_, RunnerManagerState>,
) -> Result<HashMap<String, RuntimeStatus>, String> {
    let probed = probe_all_runtimes().await;
    let mut guard = state.runtime_cache.lock().await;
    *guard = Some(probed.clone());
    Ok(probed)
}

fn create_run_temp_dir(prefix: &str) -> Result<PathBuf, String> {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("velora-{prefix}-{nanos}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create temp run dir: {e}"))?;
    Ok(dir)
}

fn safe_source_filename(filename: &str, default_name: &str) -> String {
    sanitize_relative_path(filename)
        .ok()
        .and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_string()))
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| default_name.to_string())
}

fn extract_error_lines(stderr: &str) -> Vec<u32> {
    let mut lines = Vec::new();
    for raw_line in stderr.lines() {
        // Match `<file>:<line>:<col>:` or `line <num>`
        if let Some(idx) = raw_line.find(".c:")
            .or_else(|| raw_line.find(".cpp:"))
            .or_else(|| raw_line.find(".rs:"))
            .or_else(|| raw_line.find(".go:"))
            .or_else(|| raw_line.find(".java:"))
            .or_else(|| raw_line.find(".js:"))
            .or_else(|| raw_line.find(".cs("))
            .or_else(|| raw_line.find(".cs:"))
            .or_else(|| raw_line.find(".kt:"))
            .or_else(|| raw_line.find(".swift:"))
            .or_else(|| raw_line.find(".dart:"))
            .or_else(|| raw_line.find(".hs:"))
            .or_else(|| raw_line.find(".scala:"))
            .or_else(|| raw_line.find(".py:"))
            .or_else(|| raw_line.find(".rb:"))
            .or_else(|| raw_line.find(".php:"))
            .or_else(|| raw_line.find(".lua:"))
            .or_else(|| raw_line.find(".sh:"))
        {
            let rest = &raw_line[idx..];
            if let Some(sep) = rest.find(':').or_else(|| rest.find('(')) {
                let after = &rest[sep + 1..];
                let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
                if let Ok(num) = digits.parse::<u32>() {
                    if num > 0 && !lines.contains(&num) {
                        lines.push(num);
                    }
                }
            }
        } else if let Some(pos) = raw_line.to_ascii_lowercase().find("line ") {
            let after = &raw_line[pos + 5..];
            let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
            if let Ok(num) = digits.parse::<u32>() {
                if num > 0 && !lines.contains(&num) {
                    lines.push(num);
                }
            }
        }
    }
    lines
}

async fn read_capped<R: AsyncRead + Unpin>(mut reader: R) -> String {
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let mut truncated = false;
    loop {
        match reader.read(&mut chunk).await {
            Ok(0) => break,
            Ok(n) => {
                let remaining = MAX_OUTPUT_BYTES.saturating_sub(buf.len());
                if remaining == 0 {
                    truncated = true;
                    break;
                }
                let take = n.min(remaining);
                buf.extend_from_slice(&chunk[..take]);
                if take < n {
                    truncated = true;
                    break;
                }
            }
            Err(_) => break,
        }
    }
    let mut out = String::from_utf8_lossy(&buf).to_string();
    if truncated {
        out.push_str("\n[velora: output truncated at 256 KiB]");
    }
    out
}

async fn wrap_with_stdbuf_if_available(
    program: String,
    args: Vec<String>,
) -> (String, Vec<String>) {
    #[cfg(target_os = "linux")]
    {
        if probe_command("stdbuf", &["--version"]).await.is_some() {
            let mut wrapped = Vec::with_capacity(args.len() + 3);
            wrapped.push("-o0".to_string());
            wrapped.push("-e0".to_string());
            wrapped.push(program);
            wrapped.extend(args);
            return ("stdbuf".to_string(), wrapped);
        }
    }
    (program, args)
}

enum PreparedCommand {
    Ready {
        program: String,
        args: Vec<String>,
        cwd: PathBuf,
        compile_time_ms: Option<u64>,
        compile_warnings: Option<String>,
        temp_dir: Option<PathBuf>,
    },
    CompileFailed(ExecutionResult),
    MissingRuntime(ExecutionResult),
}

async fn prepare_execution(
    state: &RunnerManagerState,
    req: &NativeRunRequest,
) -> Result<PreparedCommand, String> {
    let lang = req.language_id.to_ascii_lowercase();
    let temp_dir = create_run_temp_dir(&lang)?;

    match lang.as_str() {
        "c" | "cpp" | "rust" => {
            let (candidates, default_file) = match lang.as_str() {
                "c" => (vec![("gcc", vec!["--version"]), ("clang", vec!["--version"])], "main.c"),
                "cpp" => (vec![("g++", vec!["--version"]), ("clang++", vec!["--version"])], "main.cpp"),
                _ => (vec![("rustc", vec!["--version"])], "main.rs"),
            };
            let refs: Vec<(&str, &[&str])> = candidates
                .iter()
                .map(|(c, a)| (*c, a.as_slice()))
                .collect();
            let (compiler_opt, _) = probe_first(&refs).await;
            let Some(compiler) = compiler_opt else {
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::MissingRuntime(ExecutionResult {
                    stdout: String::new(),
                    stderr: format!("No native compiler found in PATH for {lang}."),
                    exit_code: 127,
                    duration_ms: 0,
                    compile_time_ms: None,
                    compile_warnings: None,
                    compile_error: None,
                    timed_out: None,
                    missing_runtime: Some(true),
                    error_lines: None,
                    backend: Some("native".to_string()),
                }));
            };

            let cache_key = LruBinaryCache::cache_key(&lang, &compiler, &req.code);
            {
                let mut cache = state.binary_cache.lock().await;
                if let Some(cached_bin) = cache.get(&cache_key) {
                    return Ok(PreparedCommand::Ready {
                        program: cached_bin.to_string_lossy().to_string(),
                        args: vec![],
                        cwd: temp_dir.clone(),
                        compile_time_ms: Some(0),
                        compile_warnings: None,
                        temp_dir: Some(temp_dir),
                    });
                }
            }

            let src_name = safe_source_filename(&req.filename, default_file);
            let src_path = temp_dir.join(&src_name);
            let bin_name = if cfg!(windows) { "program.exe" } else { "program" };
            let bin_path = temp_dir.join(bin_name);
            tokio::fs::write(&src_path, req.code.as_bytes())
                .await
                .map_err(|e| format!("Failed to write source file: {e}"))?;

            // Disable libc stdout/stderr block buffering when running over pipes so prompts
            // printed before scanf/cin/fgets appear immediately in the interactive Output pane.
            let unbuf_path = if lang == "c" {
                let p = temp_dir.join("_velora_stdio_unbuf.c");
                tokio::fs::write(
                    &p,
                    b"#include <stdio.h>\n__attribute__((constructor))\nstatic void __velora_unbuffer_stdio(void) {\n    setvbuf(stdout, NULL, _IONBF, 0);\n    setvbuf(stderr, NULL, _IONBF, 0);\n}\n",
                )
                .await
                .map_err(|e| format!("Failed to write stdio unbuffer shim: {e}"))?;
                Some(p)
            } else if lang == "cpp" {
                let p = temp_dir.join("_velora_stdio_unbuf.cpp");
                tokio::fs::write(
                    &p,
                    b"#include <cstdio>\n__attribute__((constructor))\nstatic void __velora_unbuffer_stdio(void) {\n    std::setvbuf(stdout, nullptr, _IONBF, 0);\n    std::setvbuf(stderr, nullptr, _IONBF, 0);\n}\n",
                )
                .await
                .map_err(|e| format!("Failed to write stdio unbuffer shim: {e}"))?;
                Some(p)
            } else {
                None
            };

            let compile_start = Instant::now();
            let mut cmd = Command::new(&compiler);
            match lang.as_str() {
                "c" => {
                    cmd.arg(&src_path);
                    if let Some(ref shim) = unbuf_path {
                        cmd.arg(shim);
                    }
                    cmd.arg("-O2").arg("-Wall").arg("-o").arg(&bin_path);
                    #[cfg(unix)]
                    cmd.arg("-lm");
                }
                "cpp" => {
                    cmd.arg(&src_path);
                    if let Some(ref shim) = unbuf_path {
                        cmd.arg(shim);
                    }
                    cmd.arg("-std=c++17").arg("-O2").arg("-Wall").arg("-o").arg(&bin_path);
                }
                _ => {
                    cmd.arg(&src_path).arg("-O").arg("-o").arg(&bin_path);
                }
            }
            cmd.current_dir(&temp_dir)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());

            let output = tokio::time::timeout(Duration::from_secs(20), cmd.output())
                .await
                .map_err(|_| "Compilation timed out after 20s".to_string())?
                .map_err(|e| format!("Failed to invoke compiler {compiler}: {e}"))?;

            let compile_time_ms = compile_start.elapsed().as_millis() as u64;
            let compile_stderr = String::from_utf8_lossy(&output.stderr).to_string();

            if !output.status.success() {
                let error_lines = extract_error_lines(&compile_stderr);
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::CompileFailed(ExecutionResult {
                    stdout: String::from_utf8_lossy(&output.stdout).to_string(),
                    stderr: compile_stderr,
                    exit_code: output.status.code().unwrap_or(1),
                    duration_ms: compile_time_ms,
                    compile_time_ms: Some(compile_time_ms),
                    compile_warnings: None,
                    compile_error: Some(true),
                    timed_out: None,
                    missing_runtime: None,
                    error_lines: if error_lines.is_empty() {
                        None
                    } else {
                        Some(error_lines)
                    },
                    backend: Some("native".to_string()),
                }));
            }

            let cached_path = {
                let mut cache = state.binary_cache.lock().await;
                cache.insert(cache_key, &bin_path).unwrap_or(bin_path)
            };

            Ok(PreparedCommand::Ready {
                program: cached_path.to_string_lossy().to_string(),
                args: vec![],
                cwd: temp_dir.clone(),
                compile_time_ms: Some(compile_time_ms),
                compile_warnings: if compile_stderr.trim().is_empty() {
                    None
                } else {
                    Some(compile_stderr)
                },
                temp_dir: Some(temp_dir),
            })
        }
        "python" => {
            let (interp, _) = probe_first(&[
                ("python3", &["--version"]),
                ("python", &["--version"]),
            ])
            .await;
            let Some(program) = interp else {
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::MissingRuntime(ExecutionResult {
                    stdout: String::new(),
                    stderr: "Python interpreter not found in PATH.".to_string(),
                    exit_code: 127,
                    duration_ms: 0,
                    compile_time_ms: None,
                    compile_warnings: None,
                    compile_error: None,
                    timed_out: None,
                    missing_runtime: Some(true),
                    error_lines: None,
                    backend: Some("native".to_string()),
                }));
            };
            let src_path = temp_dir.join(safe_source_filename(&req.filename, "main.py"));
            tokio::fs::write(&src_path, req.code.as_bytes())
                .await
                .map_err(|e| format!("Failed to write Python file: {e}"))?;
            Ok(PreparedCommand::Ready {
                program,
                args: vec!["-u".to_string(), src_path.to_string_lossy().to_string()],
                cwd: temp_dir.clone(),
                compile_time_ms: None,
                compile_warnings: None,
                temp_dir: Some(temp_dir),
            })
        }
        "javascript" => {
            let (node_bin, _) = probe_first(&[("node", &["--version"])]).await;
            let Some(program) = node_bin else {
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::MissingRuntime(ExecutionResult {
                    stdout: String::new(),
                    stderr: "Node.js not found in PATH.".to_string(),
                    exit_code: 127,
                    duration_ms: 0,
                    compile_time_ms: None,
                    compile_warnings: None,
                    compile_error: None,
                    timed_out: None,
                    missing_runtime: Some(true),
                    error_lines: None,
                    backend: Some("native".to_string()),
                }));
            };
            let src_path = temp_dir.join(safe_source_filename(&req.filename, "main.js"));
            tokio::fs::write(&src_path, req.code.as_bytes())
                .await
                .map_err(|e| format!("Failed to write JS file: {e}"))?;
            Ok(PreparedCommand::Ready {
                program,
                args: vec![src_path.to_string_lossy().to_string()],
                cwd: temp_dir.clone(),
                compile_time_ms: None,
                compile_warnings: None,
                temp_dir: Some(temp_dir),
            })
        }
        "go" => {
            let (go_bin, _) = probe_first(&[("go", &["version"])]).await;
            let Some(program) = go_bin else {
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::MissingRuntime(ExecutionResult {
                    stdout: String::new(),
                    stderr: "Go toolchain not found in PATH.".to_string(),
                    exit_code: 127,
                    duration_ms: 0,
                    compile_time_ms: None,
                    compile_warnings: None,
                    compile_error: None,
                    timed_out: None,
                    missing_runtime: Some(true),
                    error_lines: None,
                    backend: Some("native".to_string()),
                }));
            };
            let src_path = temp_dir.join(safe_source_filename(&req.filename, "main.go"));
            tokio::fs::write(&src_path, req.code.as_bytes())
                .await
                .map_err(|e| format!("Failed to write Go file: {e}"))?;
            Ok(PreparedCommand::Ready {
                program,
                args: vec!["run".to_string(), src_path.to_string_lossy().to_string()],
                cwd: temp_dir.clone(),
                compile_time_ms: None,
                compile_warnings: None,
                temp_dir: Some(temp_dir),
            })
        }
        "bash" | "php" | "ruby" | "perl" | "lua" | "r" | "dart" => {
            let (candidates, ext, prefix_args): (Vec<(&str, &[&str])>, &str, Vec<&str>) =
                match lang.as_str() {
                    "bash" => (vec![("bash", &["--version"])], "main.sh", vec![]),
                    "php" => (
                        vec![("php", &["--version"])],
                        "main.php",
                        vec!["-d", "output_buffering=0", "-d", "implicit_flush=1"],
                    ),
                    "ruby" => (vec![("ruby", &["--version"])], "main.rb", vec![]),
                    "perl" => (vec![("perl", &["-v"])], "main.pl", vec![]),
                    "lua" => (
                        vec![("lua", &["-v"]), ("lua5.4", &["-v"])],
                        "main.lua",
                        vec!["-e", "io.stdout:setvbuf('no');io.stderr:setvbuf('no')"],
                    ),
                    "r" => (vec![("Rscript", &["--version"])], "main.R", vec![]),
                    _ => (vec![("dart", &["--version"])], "main.dart", vec!["run"]),
                };
            let (bin, _) = probe_first(&candidates).await;
            let Some(program) = bin else {
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::MissingRuntime(ExecutionResult {
                    stdout: String::new(),
                    stderr: format!("{} runtime not found in PATH.", lang),
                    exit_code: 127,
                    duration_ms: 0,
                    compile_time_ms: None,
                    compile_warnings: None,
                    compile_error: None,
                    timed_out: None,
                    missing_runtime: Some(true),
                    error_lines: None,
                    backend: Some("native".to_string()),
                }));
            };
            let src_path = temp_dir.join(safe_source_filename(&req.filename, ext));
            tokio::fs::write(&src_path, req.code.as_bytes())
                .await
                .map_err(|e| format!("Failed to write source file: {e}"))?;
            let mut args: Vec<String> = prefix_args.into_iter().map(|s| s.to_string()).collect();
            if lang == "ruby" {
                let shim_path = temp_dir.join("_velora_stdio_unbuf.rb");
                tokio::fs::write(&shim_path, b"$stdout.sync = true\n$stderr.sync = true\n")
                    .await
                    .map_err(|e| format!("Failed to write Ruby stdio unbuffer shim: {e}"))?;
                args.push("-r".to_string());
                args.push(shim_path.to_string_lossy().to_string());
            }
            args.push(src_path.to_string_lossy().to_string());
            let (program, args) = if lang == "r" {
                wrap_with_stdbuf_if_available(program, args).await
            } else {
                (program, args)
            };
            Ok(PreparedCommand::Ready {
                program,
                args,
                cwd: temp_dir.clone(),
                compile_time_ms: None,
                compile_warnings: None,
                temp_dir: Some(temp_dir),
            })
        }
        "csharp" => {
            let (mcs_bin, _) = probe_first(&[("mcs", &["--version"])]).await;
            let (mono_bin, _) = probe_first(&[("mono", &["--version"])]).await;
            if let (Some(mcs), Some(mono)) = (mcs_bin, mono_bin) {
                let cache_key = LruBinaryCache::cache_key(&lang, &mcs, &req.code);
                {
                    let mut cache = state.binary_cache.lock().await;
                    if let Some(cached_exe) = cache.get_with_ext(&cache_key, Some("exe")) {
                        return Ok(PreparedCommand::Ready {
                            program: mono,
                            args: vec![cached_exe.to_string_lossy().to_string()],
                            cwd: temp_dir.clone(),
                            compile_time_ms: Some(0),
                            compile_warnings: None,
                            temp_dir: Some(temp_dir),
                        });
                    }
                }
                let src_path = temp_dir.join(safe_source_filename(&req.filename, "Program.cs"));
                let exe_path = temp_dir.join("Program.exe");
                tokio::fs::write(&src_path, req.code.as_bytes())
                    .await
                    .map_err(|e| format!("Failed to write C# file: {e}"))?;
                let compile_start = Instant::now();
                let compile_out = tokio::time::timeout(
                    Duration::from_secs(20),
                    Command::new(&mcs)
                        .arg(format!("-out:{}", exe_path.to_string_lossy()))
                        .arg(&src_path)
                        .current_dir(&temp_dir)
                        .output(),
                )
                .await
                .map_err(|_| "C# compilation timed out after 20s".to_string())?
                .map_err(|e| format!("Failed to run mcs: {e}"))?;
                let compile_time_ms = compile_start.elapsed().as_millis() as u64;
                let compile_stderr = String::from_utf8_lossy(&compile_out.stderr).to_string();
                let compile_stdout = String::from_utf8_lossy(&compile_out.stdout).to_string();
                if !compile_out.status.success() {
                    let combined = if compile_stderr.is_empty() {
                        compile_stdout.clone()
                    } else {
                        compile_stderr
                    };
                    let error_lines = extract_error_lines(&combined);
                    let _ = std::fs::remove_dir_all(&temp_dir);
                    return Ok(PreparedCommand::CompileFailed(ExecutionResult {
                        stdout: compile_stdout,
                        stderr: combined,
                        exit_code: compile_out.status.code().unwrap_or(1),
                        duration_ms: compile_time_ms,
                        compile_time_ms: Some(compile_time_ms),
                        compile_warnings: None,
                        compile_error: Some(true),
                        timed_out: None,
                        missing_runtime: None,
                        error_lines: if error_lines.is_empty() {
                            None
                        } else {
                            Some(error_lines)
                        },
                        backend: Some("native".to_string()),
                    }));
                }
                let cached_exe = {
                    let mut cache = state.binary_cache.lock().await;
                    cache
                        .insert_with_ext(cache_key, Some("exe"), &exe_path)
                        .unwrap_or(exe_path)
                };
                return Ok(PreparedCommand::Ready {
                    program: mono,
                    args: vec![cached_exe.to_string_lossy().to_string()],
                    cwd: temp_dir.clone(),
                    compile_time_ms: Some(compile_time_ms),
                    compile_warnings: if compile_stderr.trim().is_empty() {
                        None
                    } else {
                        Some(compile_stderr)
                    },
                    temp_dir: Some(temp_dir),
                });
            }

            let (dotnet_bin, _) = probe_first(&[("dotnet", &["--version"])]).await;
            let Some(dotnet) = dotnet_bin else {
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::MissingRuntime(ExecutionResult {
                    stdout: String::new(),
                    stderr: "C# toolchain (mcs/mono or dotnet) not found in PATH.".to_string(),
                    exit_code: 127,
                    duration_ms: 0,
                    compile_time_ms: None,
                    compile_warnings: None,
                    compile_error: None,
                    timed_out: None,
                    missing_runtime: Some(true),
                    error_lines: None,
                    backend: Some("native".to_string()),
                }));
            };
            let csproj = r#"<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net8.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
  </PropertyGroup>
</Project>
"#;
            tokio::fs::write(temp_dir.join("VeloraApp.csproj"), csproj.as_bytes())
                .await
                .map_err(|e| format!("Failed to write csproj: {e}"))?;
            tokio::fs::write(temp_dir.join("Program.cs"), req.code.as_bytes())
                .await
                .map_err(|e| format!("Failed to write Program.cs: {e}"))?;
            Ok(PreparedCommand::Ready {
                program: dotnet,
                args: vec!["run".to_string(), "--nologo".to_string()],
                cwd: temp_dir.clone(),
                compile_time_ms: None,
                compile_warnings: None,
                temp_dir: Some(temp_dir),
            })
        }
        "kotlin" => {
            let (kotlinc_bin, _) = probe_first(&[("kotlinc", &["-version"])]).await;
            let (java_bin, _) = probe_first(&[("java", &["-version"])]).await;
            let (Some(kotlinc), Some(java)) = (kotlinc_bin, java_bin) else {
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::MissingRuntime(ExecutionResult {
                    stdout: String::new(),
                    stderr: "Kotlin toolchain (kotlinc/java) not found in PATH.".to_string(),
                    exit_code: 127,
                    duration_ms: 0,
                    compile_time_ms: None,
                    compile_warnings: None,
                    compile_error: None,
                    timed_out: None,
                    missing_runtime: Some(true),
                    error_lines: None,
                    backend: Some("native".to_string()),
                }));
            };
            let cache_key = LruBinaryCache::cache_key(&lang, &kotlinc, &req.code);
            {
                let mut cache = state.binary_cache.lock().await;
                if let Some(cached_jar) = cache.get_with_ext(&cache_key, Some("jar")) {
                    return Ok(PreparedCommand::Ready {
                        program: java,
                        args: vec!["-jar".to_string(), cached_jar.to_string_lossy().to_string()],
                        cwd: temp_dir.clone(),
                        compile_time_ms: Some(0),
                        compile_warnings: None,
                        temp_dir: Some(temp_dir),
                    });
                }
            }
            let src_path = temp_dir.join(safe_source_filename(&req.filename, "Main.kt"));
            let jar_path = temp_dir.join("program.jar");
            tokio::fs::write(&src_path, req.code.as_bytes())
                .await
                .map_err(|e| format!("Failed to write Kotlin file: {e}"))?;
            let compile_start = Instant::now();
            let compile_out = tokio::time::timeout(
                Duration::from_secs(30),
                Command::new(&kotlinc)
                    .arg(&src_path)
                    .arg("-include-runtime")
                    .arg("-d")
                    .arg(&jar_path)
                    .current_dir(&temp_dir)
                    .output(),
            )
            .await
            .map_err(|_| "Kotlin compilation timed out after 30s".to_string())?
            .map_err(|e| format!("Failed to run kotlinc: {e}"))?;
            let compile_time_ms = compile_start.elapsed().as_millis() as u64;
            let compile_stderr = String::from_utf8_lossy(&compile_out.stderr).to_string();
            if !compile_out.status.success() {
                let error_lines = extract_error_lines(&compile_stderr);
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::CompileFailed(ExecutionResult {
                    stdout: String::from_utf8_lossy(&compile_out.stdout).to_string(),
                    stderr: compile_stderr,
                    exit_code: compile_out.status.code().unwrap_or(1),
                    duration_ms: compile_time_ms,
                    compile_time_ms: Some(compile_time_ms),
                    compile_warnings: None,
                    compile_error: Some(true),
                    timed_out: None,
                    missing_runtime: None,
                    error_lines: if error_lines.is_empty() {
                        None
                    } else {
                        Some(error_lines)
                    },
                    backend: Some("native".to_string()),
                }));
            }
            let cached_jar = {
                let mut cache = state.binary_cache.lock().await;
                cache
                    .insert_with_ext(cache_key, Some("jar"), &jar_path)
                    .unwrap_or(jar_path)
            };
            Ok(PreparedCommand::Ready {
                program: java,
                args: vec!["-jar".to_string(), cached_jar.to_string_lossy().to_string()],
                cwd: temp_dir.clone(),
                compile_time_ms: Some(compile_time_ms),
                compile_warnings: if compile_stderr.trim().is_empty() {
                    None
                } else {
                    Some(compile_stderr)
                },
                temp_dir: Some(temp_dir),
            })
        }
        "swift" => {
            let (swiftc_bin, _) = probe_first(&[("swiftc", &["--version"])]).await;
            if let Some(swiftc) = swiftc_bin {
                let cache_key = LruBinaryCache::cache_key(&lang, &swiftc, &req.code);
                {
                    let mut cache = state.binary_cache.lock().await;
                    if let Some(cached_bin) = cache.get(&cache_key) {
                        return Ok(PreparedCommand::Ready {
                            program: cached_bin.to_string_lossy().to_string(),
                            args: vec![],
                            cwd: temp_dir.clone(),
                            compile_time_ms: Some(0),
                            compile_warnings: None,
                            temp_dir: Some(temp_dir),
                        });
                    }
                }
                let src_path = temp_dir.join(safe_source_filename(&req.filename, "main.swift"));
                let bin_name = if cfg!(windows) { "program.exe" } else { "program" };
                let bin_path = temp_dir.join(bin_name);
                tokio::fs::write(&src_path, req.code.as_bytes())
                    .await
                    .map_err(|e| format!("Failed to write Swift file: {e}"))?;
                let compile_start = Instant::now();
                let compile_out = tokio::time::timeout(
                    Duration::from_secs(30),
                    Command::new(&swiftc)
                        .arg("-Onone")
                        .arg(&src_path)
                        .arg("-o")
                        .arg(&bin_path)
                        .current_dir(&temp_dir)
                        .output(),
                )
                .await
                .map_err(|_| "Swift compilation timed out after 30s".to_string())?
                .map_err(|e| format!("Failed to run swiftc: {e}"))?;
                let compile_time_ms = compile_start.elapsed().as_millis() as u64;
                let compile_stderr = String::from_utf8_lossy(&compile_out.stderr).to_string();
                if !compile_out.status.success() {
                    let error_lines = extract_error_lines(&compile_stderr);
                    let _ = std::fs::remove_dir_all(&temp_dir);
                    return Ok(PreparedCommand::CompileFailed(ExecutionResult {
                        stdout: String::from_utf8_lossy(&compile_out.stdout).to_string(),
                        stderr: compile_stderr,
                        exit_code: compile_out.status.code().unwrap_or(1),
                        duration_ms: compile_time_ms,
                        compile_time_ms: Some(compile_time_ms),
                        compile_warnings: None,
                        compile_error: Some(true),
                        timed_out: None,
                        missing_runtime: None,
                        error_lines: if error_lines.is_empty() {
                            None
                        } else {
                            Some(error_lines)
                        },
                        backend: Some("native".to_string()),
                    }));
                }
                let cached_bin = {
                    let mut cache = state.binary_cache.lock().await;
                    cache.insert(cache_key, &bin_path).unwrap_or(bin_path)
                };
                return Ok(PreparedCommand::Ready {
                    program: cached_bin.to_string_lossy().to_string(),
                    args: vec![],
                    cwd: temp_dir.clone(),
                    compile_time_ms: Some(compile_time_ms),
                    compile_warnings: if compile_stderr.trim().is_empty() {
                        None
                    } else {
                        Some(compile_stderr)
                    },
                    temp_dir: Some(temp_dir),
                });
            }

            let (swift_bin, _) = probe_first(&[("swift", &["--version"])]).await;
            let Some(swift) = swift_bin else {
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::MissingRuntime(ExecutionResult {
                    stdout: String::new(),
                    stderr: "Swift toolchain (swiftc/swift) not found in PATH.".to_string(),
                    exit_code: 127,
                    duration_ms: 0,
                    compile_time_ms: None,
                    compile_warnings: None,
                    compile_error: None,
                    timed_out: None,
                    missing_runtime: Some(true),
                    error_lines: None,
                    backend: Some("native".to_string()),
                }));
            };
            let src_path = temp_dir.join(safe_source_filename(&req.filename, "main.swift"));
            tokio::fs::write(&src_path, req.code.as_bytes())
                .await
                .map_err(|e| format!("Failed to write Swift file: {e}"))?;
            Ok(PreparedCommand::Ready {
                program: swift,
                args: vec![src_path.to_string_lossy().to_string()],
                cwd: temp_dir.clone(),
                compile_time_ms: None,
                compile_warnings: None,
                temp_dir: Some(temp_dir),
            })
        }
        "haskell" => {
            let (ghc_bin, _) = probe_first(&[("ghc", &["--version"])]).await;
            let Some(ghc) = ghc_bin else {
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::MissingRuntime(ExecutionResult {
                    stdout: String::new(),
                    stderr: "GHC Haskell compiler not found in PATH.".to_string(),
                    exit_code: 127,
                    duration_ms: 0,
                    compile_time_ms: None,
                    compile_warnings: None,
                    compile_error: None,
                    timed_out: None,
                    missing_runtime: Some(true),
                    error_lines: None,
                    backend: Some("native".to_string()),
                }));
            };
            let cache_key = LruBinaryCache::cache_key(&lang, &ghc, &req.code);
            {
                let mut cache = state.binary_cache.lock().await;
                if let Some(cached_bin) = cache.get(&cache_key) {
                    return Ok(PreparedCommand::Ready {
                        program: cached_bin.to_string_lossy().to_string(),
                        args: vec![],
                        cwd: temp_dir.clone(),
                        compile_time_ms: Some(0),
                        compile_warnings: None,
                        temp_dir: Some(temp_dir),
                    });
                }
            }
            let src_path = temp_dir.join(safe_source_filename(&req.filename, "Main.hs"));
            let obj_dir = temp_dir.join("ghc-obj");
            let bin_name = if cfg!(windows) { "program.exe" } else { "program" };
            let bin_path = temp_dir.join(bin_name);
            let _ = std::fs::create_dir_all(&obj_dir);
            tokio::fs::write(&src_path, req.code.as_bytes())
                .await
                .map_err(|e| format!("Failed to write Haskell file: {e}"))?;
            let compile_start = Instant::now();
            let compile_out = tokio::time::timeout(
                Duration::from_secs(30),
                Command::new(&ghc)
                    .arg("-O0")
                    .arg("-outputdir")
                    .arg(&obj_dir)
                    .arg("-o")
                    .arg(&bin_path)
                    .arg(&src_path)
                    .current_dir(&temp_dir)
                    .output(),
            )
            .await
            .map_err(|_| "Haskell compilation timed out after 30s".to_string())?
            .map_err(|e| format!("Failed to run ghc: {e}"))?;
            let compile_time_ms = compile_start.elapsed().as_millis() as u64;
            let compile_stderr = String::from_utf8_lossy(&compile_out.stderr).to_string();
            if !compile_out.status.success() {
                let error_lines = extract_error_lines(&compile_stderr);
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::CompileFailed(ExecutionResult {
                    stdout: String::from_utf8_lossy(&compile_out.stdout).to_string(),
                    stderr: compile_stderr,
                    exit_code: compile_out.status.code().unwrap_or(1),
                    duration_ms: compile_time_ms,
                    compile_time_ms: Some(compile_time_ms),
                    compile_warnings: None,
                    compile_error: Some(true),
                    timed_out: None,
                    missing_runtime: None,
                    error_lines: if error_lines.is_empty() {
                        None
                    } else {
                        Some(error_lines)
                    },
                    backend: Some("native".to_string()),
                }));
            }
            let cached_bin = {
                let mut cache = state.binary_cache.lock().await;
                cache.insert(cache_key, &bin_path).unwrap_or(bin_path)
            };
            Ok(PreparedCommand::Ready {
                program: cached_bin.to_string_lossy().to_string(),
                args: vec![],
                cwd: temp_dir.clone(),
                compile_time_ms: Some(compile_time_ms),
                compile_warnings: if compile_stderr.trim().is_empty() {
                    None
                } else {
                    Some(compile_stderr)
                },
                temp_dir: Some(temp_dir),
            })
        }
        "scala" => {
            let (scalac_bin, _) = probe_first(&[("scalac", &["-version"])]).await;
            let (scala_bin, _) = probe_first(&[("scala", &["-version"])]).await;
            let (Some(scalac), Some(scala)) = (scalac_bin, scala_bin) else {
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::MissingRuntime(ExecutionResult {
                    stdout: String::new(),
                    stderr: "Scala toolchain (scalac/scala) not found in PATH.".to_string(),
                    exit_code: 127,
                    duration_ms: 0,
                    compile_time_ms: None,
                    compile_warnings: None,
                    compile_error: None,
                    timed_out: None,
                    missing_runtime: Some(true),
                    error_lines: None,
                    backend: Some("native".to_string()),
                }));
            };
            let src_name = safe_source_filename(&req.filename, "Main.scala");
            let src_path = temp_dir.join(&src_name);
            let out_dir = temp_dir.join("classes");
            let _ = std::fs::create_dir_all(&out_dir);
            tokio::fs::write(&src_path, req.code.as_bytes())
                .await
                .map_err(|e| format!("Failed to write Scala file: {e}"))?;
            let compile_start = Instant::now();
            let compile_out = tokio::time::timeout(
                Duration::from_secs(30),
                Command::new(&scalac)
                    .arg("-d")
                    .arg(&out_dir)
                    .arg(&src_path)
                    .current_dir(&temp_dir)
                    .output(),
            )
            .await
            .map_err(|_| "Scala compilation timed out after 30s".to_string())?
            .map_err(|e| format!("Failed to run scalac: {e}"))?;
            let compile_time_ms = compile_start.elapsed().as_millis() as u64;
            let compile_stderr = String::from_utf8_lossy(&compile_out.stderr).to_string();
            if !compile_out.status.success() {
                let error_lines = extract_error_lines(&compile_stderr);
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::CompileFailed(ExecutionResult {
                    stdout: String::from_utf8_lossy(&compile_out.stdout).to_string(),
                    stderr: compile_stderr,
                    exit_code: compile_out.status.code().unwrap_or(1),
                    duration_ms: compile_time_ms,
                    compile_time_ms: Some(compile_time_ms),
                    compile_warnings: None,
                    compile_error: Some(true),
                    timed_out: None,
                    missing_runtime: None,
                    error_lines: if error_lines.is_empty() {
                        None
                    } else {
                        Some(error_lines)
                    },
                    backend: Some("native".to_string()),
                }));
            }
            let main_object = req
                .code
                .lines()
                .find_map(|line| {
                    let trimmed = line.trim();
                    trimmed.strip_prefix("object ").and_then(|rest| {
                        rest.split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                            .next()
                            .filter(|s| !s.is_empty())
                            .map(|s| s.to_string())
                    })
                })
                .unwrap_or_else(|| "Main".to_string());
            Ok(PreparedCommand::Ready {
                program: scala,
                args: vec![
                    "-cp".to_string(),
                    out_dir.to_string_lossy().to_string(),
                    main_object,
                ],
                cwd: temp_dir.clone(),
                compile_time_ms: Some(compile_time_ms),
                compile_warnings: if compile_stderr.trim().is_empty() {
                    None
                } else {
                    Some(compile_stderr)
                },
                temp_dir: Some(temp_dir),
            })
        }
        "java" => {
            let (javac_bin, _) = probe_first(&[("javac", &["-version"])]).await;
            let (java_bin, _) = probe_first(&[("java", &["-version"])]).await;
            if javac_bin.is_none() || java_bin.is_none() {
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::MissingRuntime(ExecutionResult {
                    stdout: String::new(),
                    stderr: "JDK (javac/java) not found in PATH.".to_string(),
                    exit_code: 127,
                    duration_ms: 0,
                    compile_time_ms: None,
                    compile_warnings: None,
                    compile_error: None,
                    timed_out: None,
                    missing_runtime: Some(true),
                    error_lines: None,
                    backend: Some("native".to_string()),
                }));
            }
            let src_name = safe_source_filename(&req.filename, "Main.java");
            let src_path = temp_dir.join(&src_name);
            tokio::fs::write(&src_path, req.code.as_bytes())
                .await
                .map_err(|e| format!("Failed to write Java file: {e}"))?;

            let compile_start = Instant::now();
            let compile_out = Command::new("javac")
                .arg(&src_path)
                .current_dir(&temp_dir)
                .output()
                .await
                .map_err(|e| format!("Failed to run javac: {e}"))?;
            let compile_time_ms = compile_start.elapsed().as_millis() as u64;

            if !compile_out.status.success() {
                let stderr = String::from_utf8_lossy(&compile_out.stderr).to_string();
                let error_lines = extract_error_lines(&stderr);
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Ok(PreparedCommand::CompileFailed(ExecutionResult {
                    stdout: String::from_utf8_lossy(&compile_out.stdout).to_string(),
                    stderr,
                    exit_code: compile_out.status.code().unwrap_or(1),
                    duration_ms: compile_time_ms,
                    compile_time_ms: Some(compile_time_ms),
                    compile_warnings: None,
                    compile_error: Some(true),
                    timed_out: None,
                    missing_runtime: None,
                    error_lines: if error_lines.is_empty() {
                        None
                    } else {
                        Some(error_lines)
                    },
                    backend: Some("native".to_string()),
                }));
            }

            let class_name = Path::new(&src_name)
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "Main".to_string());

            Ok(PreparedCommand::Ready {
                program: "java".to_string(),
                args: vec![
                    "-cp".to_string(),
                    temp_dir.to_string_lossy().to_string(),
                    class_name,
                ],
                cwd: temp_dir.clone(),
                compile_time_ms: Some(compile_time_ms),
                compile_warnings: None,
                temp_dir: Some(temp_dir),
            })
        }
        _ => {
            let _ = std::fs::remove_dir_all(&temp_dir);
            Ok(PreparedCommand::MissingRuntime(ExecutionResult {
                stdout: String::new(),
                stderr: format!("Native runner does not support language: {}", req.language_id),
                exit_code: 127,
                duration_ms: 0,
                compile_time_ms: None,
                compile_warnings: None,
                compile_error: None,
                timed_out: None,
                missing_runtime: Some(true),
                error_lines: None,
                backend: Some("native".to_string()),
            }))
        }
    }
}

#[tauri::command]
pub async fn run_native_batch(
    state: State<'_, RunnerManagerState>,
    req: NativeRunRequest,
) -> Result<ExecutionResult, String> {
    let prepared = prepare_execution(&state, &req).await?;
    let (program, args, cwd, compile_time_ms, compile_warnings, temp_dir) = match prepared {
        PreparedCommand::Ready {
            program,
            args,
            cwd,
            compile_time_ms,
            compile_warnings,
            temp_dir,
        } => (program, args, cwd, compile_time_ms, compile_warnings, temp_dir),
        PreparedCommand::CompileFailed(res) | PreparedCommand::MissingRuntime(res) => {
            return Ok(res);
        }
    };

    let timeout_ms = req.timeout_ms.unwrap_or(DEFAULT_BATCH_TIMEOUT_MS);
    let start = Instant::now();

    let mut cmd = Command::new(&program);
    cmd.args(&args)
        .current_dir(&cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if req.language_id.eq_ignore_ascii_case("perl") {
        cmd.env("PERLIO", ":unix");
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to launch {program}: {e}"))?;

    if let Some(mut stdin_pipe) = child.stdin.take() {
        let stdin_bytes = req.stdin.clone().into_bytes();
        tokio::spawn(async move {
            let _ = stdin_pipe.write_all(&stdin_bytes).await;
            let _ = stdin_pipe.shutdown().await;
        });
    }

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let stdout_task = tokio::spawn(async move {
        match stdout_pipe {
            Some(pipe) => read_capped(pipe).await,
            None => String::new(),
        }
    });
    let stderr_task = tokio::spawn(async move {
        match stderr_pipe {
            Some(pipe) => read_capped(pipe).await,
            None => String::new(),
        }
    });

    let wait_res = tokio::time::timeout(Duration::from_millis(timeout_ms), child.wait()).await;

    let (timed_out, exit_code) = match wait_res {
        Ok(Ok(status)) => (false, status.code().unwrap_or(1)),
        Ok(Err(e)) => {
            if let Some(dir) = temp_dir {
                let _ = std::fs::remove_dir_all(dir);
            }
            return Err(format!("Process wait error: {e}"));
        }
        Err(_) => {
            let _ = child.kill().await;
            (true, 124)
        }
    };

    let stdout = stdout_task.await.unwrap_or_default();
    let mut stderr = stderr_task.await.unwrap_or_default();
    if timed_out {
        if !stderr.is_empty() && !stderr.ends_with('\n') {
            stderr.push('\n');
        }
        stderr.push_str(&format!("Execution timed out after {timeout_ms} ms."));
    }

    if let Some(dir) = temp_dir {
        let _ = std::fs::remove_dir_all(dir);
    }

    let error_lines = extract_error_lines(&stderr);
    Ok(ExecutionResult {
        stdout,
        stderr,
        exit_code,
        duration_ms: start.elapsed().as_millis() as u64,
        compile_time_ms,
        compile_warnings,
        compile_error: Some(false),
        timed_out: if timed_out { Some(true) } else { None },
        missing_runtime: None,
        error_lines: if error_lines.is_empty() {
            None
        } else {
            Some(error_lines)
        },
        backend: Some("native".to_string()),
    })
}

#[tauri::command]
pub async fn spawn_interactive(
    app: AppHandle,
    state: State<'_, RunnerManagerState>,
    req: NativeRunRequest,
) -> Result<String, String> {
    let run_id = match &req.run_id {
        Some(id) => validate_safe_id(id)?,
        None => {
            let nanos = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos();
            format!("run_{nanos}")
        }
    };

    let prepared = prepare_execution(&state, &req).await?;
    let (program, args, cwd, compile_time_ms, compile_warnings, temp_dir) = match prepared {
        PreparedCommand::Ready {
            program,
            args,
            cwd,
            compile_time_ms,
            compile_warnings,
            temp_dir,
        } => (program, args, cwd, compile_time_ms, compile_warnings, temp_dir),
        PreparedCommand::CompileFailed(res) | PreparedCommand::MissingRuntime(res) => {
            if !res.stderr.is_empty() {
                let _ = app.emit(
                    "runner://output",
                    RunnerOutputEvent {
                        run_id: run_id.clone(),
                        stream: "stderr".to_string(),
                        text: res.stderr.clone(),
                    },
                );
            }
            let _ = app.emit(
                "runner://exit",
                RunnerExitEvent {
                    run_id: run_id.clone(),
                    result: res,
                },
            );
            return Ok(run_id);
        }
    };

    let start = Instant::now();
    let mut cmd = Command::new(&program);
    cmd.args(&args)
        .current_dir(&cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if req.language_id.eq_ignore_ascii_case("perl") {
        cmd.env("PERLIO", ":unix");
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn {program}: {e}"))?;

    let stdin = child.stdin.take();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let child_arc = Arc::new(Mutex::new(child));
    let active_entry = Arc::new(Mutex::new(ActiveRun {
        stdin,
        child: child_arc.clone(),
        _temp_dir: temp_dir.clone(),
    }));

    {
        let mut active = state.active_runs.lock().await;
        active.insert(run_id.clone(), active_entry);
    }

    let app_out = app.clone();
    let run_id_out = run_id.clone();
    let stdout_handle = tokio::spawn(async move {
        let mut collected = String::new();
        if let Some(mut pipe) = stdout {
            let mut buf = [0u8; 2048];
            while let Ok(n) = pipe.read(&mut buf).await {
                if n == 0 {
                    break;
                }
                let text = String::from_utf8_lossy(&buf[..n]).to_string();
                if collected.len() < MAX_OUTPUT_BYTES {
                    collected.push_str(&text);
                }
                let _ = app_out.emit(
                    "runner://output",
                    RunnerOutputEvent {
                        run_id: run_id_out.clone(),
                        stream: "stdout".to_string(),
                        text,
                    },
                );
            }
        }
        collected
    });

    let app_err = app.clone();
    let run_id_err = run_id.clone();
    let stderr_handle = tokio::spawn(async move {
        let mut collected = String::new();
        if let Some(mut pipe) = stderr {
            let mut buf = [0u8; 2048];
            while let Ok(n) = pipe.read(&mut buf).await {
                if n == 0 {
                    break;
                }
                let text = String::from_utf8_lossy(&buf[..n]).to_string();
                if collected.len() < MAX_OUTPUT_BYTES {
                    collected.push_str(&text);
                }
                let _ = app_err.emit(
                    "runner://output",
                    RunnerOutputEvent {
                        run_id: run_id_err.clone(),
                        stream: "stderr".to_string(),
                        text,
                    },
                );
            }
        }
        collected
    });

    let app_exit = app.clone();
    let run_id_exit = run_id.clone();
    let child_wait_arc = child_arc.clone();
    let temp_dir_cleanup = temp_dir;
    let timeout_ms = req.timeout_ms.unwrap_or(60_000);

    tokio::spawn(async move {
        let deadline = Instant::now() + Duration::from_millis(timeout_ms);
        let mut timed_out = false;
        let exit_code = loop {
            {
                let mut guard = child_wait_arc.lock().await;
                match guard.try_wait() {
                    Ok(Some(status)) => break status.code().unwrap_or(0),
                    Ok(None) => {}
                    Err(_) => break 1,
                }
            }
            if Instant::now() >= deadline {
                timed_out = true;
                let mut guard = child_wait_arc.lock().await;
                let _ = guard.kill().await;
                break 124;
            }
            tokio::time::sleep(Duration::from_millis(40)).await;
        };

        let stdout_full = stdout_handle.await.unwrap_or_default();
        let stderr_full = stderr_handle.await.unwrap_or_default();
        {
            let runner_state = app_exit.state::<RunnerManagerState>();
            let mut active = runner_state.active_runs.lock().await;
            active.remove(&run_id_exit);
        }
        if let Some(dir) = temp_dir_cleanup {
            let _ = std::fs::remove_dir_all(dir);
        }

        let error_lines = extract_error_lines(&stderr_full);
        let _ = app_exit.emit(
            "runner://exit",
            RunnerExitEvent {
                run_id: run_id_exit,
                result: ExecutionResult {
                    stdout: stdout_full,
                    stderr: stderr_full,
                    exit_code,
                    duration_ms: start.elapsed().as_millis() as u64,
                    compile_time_ms,
                    compile_warnings,
                    compile_error: Some(false),
                    timed_out: if timed_out { Some(true) } else { None },
                    missing_runtime: None,
                    error_lines: if error_lines.is_empty() {
                        None
                    } else {
                        Some(error_lines)
                    },
                    backend: Some("native".to_string()),
                },
            },
        );
    });

    Ok(run_id)
}

#[tauri::command]
pub async fn write_native_stdin(
    state: State<'_, RunnerManagerState>,
    run_id: String,
    data: String,
) -> Result<(), String> {
    let run_id = validate_safe_id(&run_id)?;
    let entry = {
        let guard = state.active_runs.lock().await;
        guard.get(&run_id).cloned()
    };

    let Some(entry) = entry else {
        return Err(format!("No active run with id: {run_id}"));
    };

    let mut run = entry.lock().await;
    if let Some(stdin) = run.stdin.as_mut() {
        stdin
            .write_all(data.as_bytes())
            .await
            .map_err(|e| format!("Failed writing stdin: {e}"))?;
        stdin
            .flush()
            .await
            .map_err(|e| format!("Failed flushing stdin: {e}"))?;
        Ok(())
    } else {
        Err("Process stdin is closed".to_string())
    }
}

#[tauri::command]
pub async fn stop_native_run(
    state: State<'_, RunnerManagerState>,
    run_id: String,
) -> Result<(), String> {
    let run_id = validate_safe_id(&run_id)?;
    let entry = {
        let mut guard = state.active_runs.lock().await;
        guard.remove(&run_id)
    };
    if let Some(entry) = entry {
        let mut run = entry.lock().await;
        run.stdin = None;
        let mut child = run.child.lock().await;
        let _ = child.kill().await;
    }
    Ok(())
}

fn parse_gnu_style_diagnostics(output: &str) -> Vec<NativeDiagnostic> {
    let mut diagnostics = Vec::new();
    for line in output.lines() {
        // Format: <file>:<line>:<col>: <severity>: <message>
        let parts: Vec<&str> = line.splitn(5, ':').collect();
        if parts.len() >= 5 {
            if let (Ok(line_num), Ok(col_num)) =
                (parts[1].trim().parse::<u32>(), parts[2].trim().parse::<u32>())
            {
                let sev_raw = parts[3].trim().to_ascii_lowercase();
                let severity = if sev_raw.contains("error") {
                    "error"
                } else if sev_raw.contains("warning") {
                    "warning"
                } else {
                    "info"
                };
                diagnostics.push(NativeDiagnostic {
                    line: line_num.max(1),
                    col: col_num.max(1),
                    severity: severity.to_string(),
                    message: parts[4].trim().to_string(),
                });
            }
        }
    }
    diagnostics
}

#[tauri::command]
pub async fn check_native_syntax(
    language_id: String,
    code: String,
) -> Result<Vec<NativeDiagnostic>, String> {
    let lang = language_id.to_ascii_lowercase();
    let temp_dir = create_run_temp_dir("syntax")?;

    let result = match lang.as_str() {
        "c" | "cpp" => {
            let (candidates, filename, std_flag): (Vec<(&str, &[&str])>, &str, Option<&str>) =
                if lang == "c" {
                    (vec![("gcc", &["--version"]), ("clang", &["--version"])], "check.c", None)
                } else {
                    (
                        vec![("g++", &["--version"]), ("clang++", &["--version"])],
                        "check.cpp",
                        Some("-std=c++17"),
                    )
                };
            let (compiler_opt, _) = probe_first(&candidates).await;
            if let Some(compiler) = compiler_opt {
                let src_path = temp_dir.join(filename);
                tokio::fs::write(&src_path, code.as_bytes())
                    .await
                    .map_err(|e| format!("Failed writing temp check file: {e}"))?;
                let mut cmd = Command::new(compiler);
                cmd.arg("-fsyntax-only").arg("-Wall");
                if let Some(flag) = std_flag {
                    cmd.arg(flag);
                }
                cmd.arg(&src_path);
                let out = tokio::time::timeout(Duration::from_secs(5), cmd.output())
                    .await
                    .map_err(|_| "Syntax check timed out".to_string())?
                    .map_err(|e| format!("Syntax check failed: {e}"))?;
                Ok(parse_gnu_style_diagnostics(&String::from_utf8_lossy(&out.stderr)))
            } else {
                Ok(vec![])
            }
        }
        "python" => {
            let (py_opt, _) = probe_first(&[
                ("python3", &["--version"]),
                ("python", &["--version"]),
            ])
            .await;
            if let Some(py) = py_opt {
                let script = "import ast, json, sys\nsrc = sys.stdin.read()\ntry:\n    ast.parse(src)\n    print('[]')\nexcept SyntaxError as e:\n    print(json.dumps([{'line': e.lineno or 1, 'col': e.offset or 1, 'severity': 'error', 'message': e.msg}]))\n";
                let mut cmd = Command::new(py);
                cmd.arg("-c")
                    .arg(script)
                    .stdin(Stdio::piped())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped());
                let mut child = cmd.spawn().map_err(|e| format!("Python check failed: {e}"))?;
                if let Some(mut stdin) = child.stdin.take() {
                    let _ = stdin.write_all(code.as_bytes()).await;
                    let _ = stdin.shutdown().await;
                }
                let out = tokio::time::timeout(Duration::from_secs(5), child.wait_with_output())
                    .await
                    .map_err(|_| "Python syntax check timed out".to_string())?
                    .map_err(|e| format!("Python syntax check error: {e}"))?;
                let stdout = String::from_utf8_lossy(&out.stdout);
                let parsed: Vec<NativeDiagnostic> =
                    serde_json::from_str(stdout.trim()).unwrap_or_default();
                Ok(parsed)
            } else {
                Ok(vec![])
            }
        }
        "javascript" => {
            let (node_opt, _) = probe_first(&[("node", &["--version"])]).await;
            if let Some(node) = node_opt {
                let src_path = temp_dir.join("check.mjs");
                tokio::fs::write(&src_path, code.as_bytes())
                    .await
                    .map_err(|e| format!("Failed writing JS check file: {e}"))?;
                let out = tokio::time::timeout(
                    Duration::from_secs(5),
                    Command::new(node).arg("--check").arg(&src_path).output(),
                )
                .await
                .map_err(|_| "JS syntax check timed out".to_string())?
                .map_err(|e| format!("JS syntax check failed: {e}"))?;
                if out.status.success() {
                    Ok(vec![])
                } else {
                    let stderr = String::from_utf8_lossy(&out.stderr);
                    let line = extract_error_lines(&stderr).into_iter().next().unwrap_or(1);
                    let msg = stderr
                        .lines()
                        .find(|l| l.contains("SyntaxError"))
                        .unwrap_or("JavaScript syntax error")
                        .trim()
                        .to_string();
                    Ok(vec![NativeDiagnostic {
                        line,
                        col: 1,
                        severity: "error".to_string(),
                        message: msg,
                    }])
                }
            } else {
                Ok(vec![])
            }
        }
        "bash" => {
            let (bash_opt, _) = probe_first(&[("bash", &["--version"])]).await;
            if let Some(bash) = bash_opt {
                let src_path = temp_dir.join("check.sh");
                tokio::fs::write(&src_path, code.as_bytes())
                    .await
                    .map_err(|e| format!("Failed writing bash check file: {e}"))?;
                let out = tokio::time::timeout(
                    Duration::from_secs(5),
                    Command::new(bash).arg("-n").arg(&src_path).output(),
                )
                .await
                .map_err(|_| "Bash syntax check timed out".to_string())?
                .map_err(|e| format!("Bash syntax check failed: {e}"))?;
                if out.status.success() {
                    Ok(vec![])
                } else {
                    let stderr = String::from_utf8_lossy(&out.stderr);
                    let line = extract_error_lines(&stderr).into_iter().next().unwrap_or(1);
                    Ok(vec![NativeDiagnostic {
                        line,
                        col: 1,
                        severity: "error".to_string(),
                        message: stderr.lines().next().unwrap_or("Bash syntax error").to_string(),
                    }])
                }
            } else {
                Ok(vec![])
            }
        }
        "rust" => {
            let (rustc_opt, _) = probe_first(&[("rustc", &["--version"])]).await;
            if let Some(rustc) = rustc_opt {
                let src_path = temp_dir.join("check.rs");
                tokio::fs::write(&src_path, code.as_bytes())
                    .await
                    .map_err(|e| format!("Failed writing Rust check file: {e}"))?;
                let out = tokio::time::timeout(
                    Duration::from_secs(8),
                    Command::new(rustc)
                        .arg("--emit=metadata")
                        .arg("--out-dir")
                        .arg(&temp_dir)
                        .arg(&src_path)
                        .output(),
                )
                .await
                .map_err(|_| "Rust syntax check timed out".to_string())?
                .map_err(|e| format!("Rust syntax check failed: {e}"))?;
                let stderr = String::from_utf8_lossy(&out.stderr);
                if out.status.success() {
                    Ok(vec![])
                } else {
                    let line = extract_error_lines(&stderr).into_iter().next().unwrap_or(1);
                    let msg = stderr
                        .lines()
                        .find(|l| l.starts_with("error"))
                        .unwrap_or("Rust compile error")
                        .to_string();
                    Ok(vec![NativeDiagnostic {
                        line,
                        col: 1,
                        severity: "error".to_string(),
                        message: msg,
                    }])
                }
            } else {
                Ok(vec![])
            }
        }
        _ => Ok(vec![]),
    };

    let _ = std::fs::remove_dir_all(&temp_dir);
    result
}
