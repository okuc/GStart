use crate::models::shortcut::Shortcut;
use crate::AppState;
use tauri::State;

/// 前端传过来的 `loginPassword` 是明文（也可能是空字符串表示“清除”）。
/// 落库前统一加密，避免数据库里出现明文密码。
fn seal_password(shortcut: &mut Shortcut) -> Result<(), String> {
    match shortcut.login_password.take() {
        Some(plain) if !plain.is_empty() && !plain.starts_with("dpapi:") => {
            shortcut.login_password = Some(crate::crypto::protect(&plain)?);
            shortcut.has_password = Some(true);
        }
        Some(_) => {
            shortcut.login_password = None;
            shortcut.has_password = Some(false);
        }
        // 前端没带这个字段时不要清空已有密码（编辑其他字段时很常见）
        None => {}
    }
    Ok(())
}

#[tauri::command]
pub fn get_shortcuts(group_id: String, state: State<AppState>) -> Result<Vec<Shortcut>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.get_shortcuts_by_group(&group_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_shortcut(mut shortcut: Shortcut, state: State<AppState>) -> Result<Shortcut, String> {
    seal_password(&mut shortcut)?;
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.insert_shortcut(&shortcut).map_err(|e| e.to_string())?;
    Ok(shortcut)
}

#[tauri::command]
pub fn update_shortcut(
    id: String,
    mut shortcut: Shortcut,
    state: State<AppState>,
) -> Result<(), String> {
    seal_password(&mut shortcut)?;
    let db = state.db.lock().map_err(|e| e.to_string())?;
    // 前端没传密码时保留库里原有密文，否则改个名字就把密码清了
    if shortcut.login_password.is_none() {
        if let Ok(Some(existing)) = db.get_shortcut_by_id(&id) {
            shortcut.login_password = existing.login_password;
            shortcut.has_password = Some(
                shortcut.login_password.as_deref().map(|p| !p.is_empty()).unwrap_or(false),
            );
        }
    }
    db.update_shortcut(&id, &shortcut)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_shortcut(id: String, state: State<AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.delete_shortcut(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn launch_shortcut(id: String, run_type: Option<String>, state: State<AppState>) -> Result<(), String> {
    let (mut effective, bases) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let shortcut = db.get_shortcut_by_id(&id).map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Shortcut not found: {id}"))?;
        db.increment_use_count(&id).map_err(|e| e.to_string())?;
        let candidates = crate::paths::candidate_bases(&db);
        (shortcut, candidates)
    }; // 启动外部程序前释放数据库锁，避免子进程/事件回调阻塞其他命令

    // Allow caller to override run_type (e.g. "admin" for "Run as administrator")
    if let Some(rt) = run_type {
        effective.run_type = rt;
    }

    // `./` 开头的相对路径按候选基准目录（VStart 安装目录 → 数据目录）还原。
    // URL / 绝对路径 / 系统命令不带前缀，走原样分支，零影响。
    effective.target = crate::paths::resolve_stored_candidates(&effective.target, &bases);
    if let Some(wd) = effective.work_dir.as_deref() {
        effective.work_dir = Some(crate::paths::resolve_stored_candidates(wd, &bases));
    }

    match effective.shortcut_type.as_str() {
        "url" => {
            open::that(normalize_url(&effective.target)).map_err(|e| e.to_string())?;
        }
        "folder" | "file" => {
            open::that(&effective.target).map_err(|e| e.to_string())?;
        }
        "application" => {
            launch_application(&effective)?;
        }
        _ => {
            return Err(format!("Unknown shortcut type: {}", effective.shortcut_type));
        }
    }

    Ok(())
}

/// 用户经常直接填 `www.baidu.com` 或 `baidu.com`，没有协议头时 ShellExecute 会当成文件路径而失败。
fn normalize_url(target: &str) -> String {
    let trimmed = target.trim();
    let has_scheme = trimmed.contains("://")
        || trimmed.starts_with("mailto:")
        || trimmed.starts_with("file:")
        || trimmed.starts_with("ms-");
    if has_scheme {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    }
}

fn launch_application(s: &Shortcut) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let target_w: Vec<u16> = OsStr::new(&s.target).encode_wide().chain(std::iter::once(0)).collect();
    let args_w: Vec<u16> = s.args.as_deref().unwrap_or("")
        .encode_utf16().chain(std::iter::once(0)).collect();
    let work_dir_w: Vec<u16> = s.work_dir.as_deref().unwrap_or("")
        .encode_utf16().chain(std::iter::once(0)).collect();
    let verb_w: Vec<u16> = match s.run_type.as_str() {
        "admin" => OsStr::new("runas").encode_wide().chain(std::iter::once(0)).collect(),
        _ => vec![],
    };

    let show_cmd = match s.run_type.as_str() {
        "maximized" => 3,
        "minimized" => 2,
        _ => SW_SHOWNORMAL,
    };

    let verb_ptr = if verb_w.is_empty() { std::ptr::null() } else { verb_w.as_ptr() };
    let args_ptr = if args_w.len() > 1 { args_w.as_ptr() } else { std::ptr::null() };
    let work_ptr = if work_dir_w.len() > 1 { work_dir_w.as_ptr() } else { std::ptr::null() };

    let result = unsafe {
        windows_sys::Win32::UI::Shell::ShellExecuteW(
            std::ptr::null_mut(),
            verb_ptr,
            target_w.as_ptr(),
            args_ptr,
            work_ptr,
            show_cmd,
        )
    };

    // ShellExecuteW returns HINSTANCE; values <= 32 indicate errors
    if (result as isize) <= 32 {
        Err(format!("Failed to launch: ShellExecuteW returned {}", result as isize))
    } else {
        Ok(())
    }
}

#[tauri::command]
pub fn get_all_shortcuts(state: State<AppState>) -> Result<Vec<Shortcut>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.get_all_shortcuts().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn search_shortcuts(
    query: String,
    state: State<AppState>,
) -> Result<Vec<Shortcut>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.search_shortcuts(&query).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::normalize_url;

    #[test]
    fn url_without_scheme_gets_https() {
        assert_eq!(normalize_url("www.baidu.com"), "https://www.baidu.com");
        assert_eq!(normalize_url("  baidu.com/s?wd=gstart "), "https://baidu.com/s?wd=gstart");
    }

    #[test]
    fn url_with_scheme_is_kept() {
        assert_eq!(normalize_url("http://a.com"), "http://a.com");
        assert_eq!(normalize_url("https://a.com"), "https://a.com");
        assert_eq!(normalize_url("file:///C:/x.html"), "file:///C:/x.html");
        assert_eq!(normalize_url("mailto:a@b.com"), "mailto:a@b.com");
    }
}
