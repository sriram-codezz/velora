use std::path::{Component, Path, PathBuf};

/// Validates a relative path inside a workspace or sandbox directory.
/// Rejects empty paths, NUL bytes, leading `/` or `\`, Windows drive letters,
/// `.` / `..` traversal components, and backslashes.
pub fn sanitize_relative_path(raw: &str) -> Result<PathBuf, String> {
    if raw.contains('\0') {
        return Err("Path contains NUL byte".to_string());
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Path cannot be empty".to_string());
    }
    if trimmed.starts_with('/') || trimmed.starts_with('\\') {
        return Err(format!("Absolute path is not allowed: {raw}"));
    }
    if trimmed.contains('\\') {
        return Err(format!("Backslashes are not allowed in relative paths: {raw}"));
    }

    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(format!("Drive-qualified path is not allowed: {raw}"));
    }

    let mut clean = PathBuf::new();
    for comp in Path::new(trimmed).components() {
        match comp {
            Component::Normal(part) => clean.push(part),
            Component::CurDir | Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Illegal path component in: {raw}"));
            }
        }
    }

    if clean.as_os_str().is_empty() {
        return Err("Path cannot be empty".to_string());
    }
    Ok(clean)
}

/// Resolves a relative path inside `root` and verifies the canonicalized target
/// (or its canonicalized existing ancestor) stays strictly inside `root`.
pub fn resolve_within_root(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let clean_rel = sanitize_relative_path(relative)?;
    let canonical_root = root
        .canonicalize()
        .map_err(|e| format!("Failed to canonicalize workspace root: {e}"))?;

    let candidate = canonical_root.join(&clean_rel);

    if candidate.exists() {
        let canonical_target = candidate
            .canonicalize()
            .map_err(|e| format!("Failed to canonicalize target path: {e}"))?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err("Path escapes workspace root boundary".to_string());
        }
        return Ok(canonical_target);
    }

    // Walk up until an existing ancestor is found to verify no symlink escapes root.
    let mut ancestor = candidate.parent();
    while let Some(dir) = ancestor {
        if dir.exists() {
            let canonical_dir = dir
                .canonicalize()
                .map_err(|e| format!("Failed to canonicalize parent directory: {e}"))?;
            if !canonical_dir.starts_with(&canonical_root) {
                return Err("Parent directory escapes workspace root boundary".to_string());
            }
            return Ok(candidate);
        }
        ancestor = dir.parent();
    }

    Err("Invalid workspace path hierarchy".to_string())
}

/// Validates a preview document / session ID or simple identifier.
pub fn validate_safe_id(id: &str) -> Result<String, String> {
    let trimmed = id.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err("Invalid identifier length".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(format!("Identifier contains unsafe characters: {id}"));
    }
    Ok(trimmed.to_string())
}
