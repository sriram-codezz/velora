mod runner;
mod security;

use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{http::Response, Manager, State};

use runner::RunnerManagerState;
use security::{sanitize_relative_path, validate_safe_id};

#[derive(Default)]
pub struct PreviewStore {
    docs: Mutex<HashMap<String, String>>,
}

#[tauri::command]
fn set_preview_document(
    state: State<'_, PreviewStore>,
    doc_id: String,
    html: String,
) -> Result<String, String> {
    let safe_id = validate_safe_id(&doc_id)?;
    let mut docs = state
        .docs
        .lock()
        .map_err(|_| "Preview store lock poisoned".to_string())?;
    // Bound in-memory preview documents so repeated edits don't grow unboundedly.
    if docs.len() > 16 && !docs.contains_key(&safe_id) {
        docs.clear();
    }
    docs.insert(safe_id.clone(), html);
    #[cfg(any(target_os = "windows", target_os = "android"))]
    {
        Ok(format!("https://preview.localhost/{safe_id}/index.html"))
    }
    #[cfg(not(any(target_os = "windows", target_os = "android")))]
    {
        Ok(format!("preview://localhost/{safe_id}/index.html"))
    }
}

#[tauri::command]
fn write_temp_preview(filename: String, html: String) -> Result<String, String> {
    let clean = sanitize_relative_path(&filename)?;
    let file_name = clean
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "preview.html".to_string());
    let dir = std::env::temp_dir().join("velora-previews");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed creating preview dir: {e}"))?;
    let target = dir.join(file_name);
    std::fs::write(&target, html.as_bytes())
        .map_err(|e| format!("Failed writing temp preview: {e}"))?;
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
fn is_flatpak() -> bool {
    std::env::var_os("FLATPAK_ID").is_some()
}

fn extract_preview_doc_id(uri: &tauri::http::Uri) -> Option<String> {
    let path = uri.path().trim_start_matches('/');
    let first_seg = path.split('/').next()?;
    if first_seg.is_empty() {
        None
    } else {
        validate_safe_id(first_seg).ok()
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .manage(PreviewStore::default())
        .manage(RunnerManagerState::default())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        .register_uri_scheme_protocol("preview", |ctx, request| {
            let store = ctx.app_handle().state::<PreviewStore>();
            let doc_id = extract_preview_doc_id(request.uri());
            let html_opt = doc_id.and_then(|id| {
                store
                    .docs
                    .lock()
                    .ok()
                    .and_then(|docs| docs.get(&id).cloned())
            });

            match html_opt {
                Some(html) => Response::builder()
                    .status(200)
                    .header("Content-Type", "text/html; charset=utf-8")
                    .header("Cross-Origin-Resource-Policy", "cross-origin")
                    .header(
                        "Content-Security-Policy",
                        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:;",
                    )
                    .body(html.into_bytes())
                    .unwrap(),
                None => Response::builder()
                    .status(404)
                    .header("Content-Type", "text/plain; charset=utf-8")
                    .header("Cross-Origin-Resource-Policy", "cross-origin")
                    .body(b"Preview document not found".to_vec())
                    .unwrap(),
            }
        });

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        builder = builder.plugin(tauri_plugin_process::init());
        if std::env::var_os("FLATPAK_ID").is_none() {
            builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
        }
    }

    builder
        .invoke_handler(tauri::generate_handler![
            set_preview_document,
            write_temp_preview,
            is_flatpak,
            runner::detect_runtimes,
            runner::refresh_runtimes,
            runner::run_native_batch,
            runner::spawn_interactive,
            runner::write_native_stdin,
            runner::stop_native_run,
            runner::check_native_syntax,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Velora");
}
