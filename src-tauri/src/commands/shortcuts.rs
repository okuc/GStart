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
    db.get_shortcuts_by_group(&group_id)
        .map_err(|e| e.to_string())
}

/// 落库前清掉从别处粘贴来的包裹引号，避免「明明存在却启动失败」。
fn sanitize_paths(shortcut: &mut Shortcut) {
    let target = crate::paths::strip_wrapping_quotes(&shortcut.target);
    if !target.is_empty() {
        shortcut.target = target;
    }
    if let Some(wd) = shortcut.work_dir.as_deref() {
        let cleaned = crate::paths::strip_wrapping_quotes(wd);
        shortcut.work_dir = if cleaned.is_empty() {
            None
        } else {
            Some(cleaned)
        };
    }
    if let Some(args) = shortcut.args.as_deref() {
        shortcut.args = Some(args.trim().to_string());
    }
}

#[tauri::command]
pub fn create_shortcut(mut shortcut: Shortcut, state: State<AppState>) -> Result<Shortcut, String> {
    sanitize_paths(&mut shortcut);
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
    sanitize_paths(&mut shortcut);
    seal_password(&mut shortcut)?;
    let db = state.db.lock().map_err(|e| e.to_string())?;
    // 前端没传密码时保留库里原有密文，否则改个名字就把密码清了
    if shortcut.login_password.is_none() {
        if let Ok(Some(existing)) = db.get_shortcut_by_id(&id) {
            shortcut.login_password = existing.login_password;
            shortcut.has_password = Some(
                shortcut
                    .login_password
                    .as_deref()
                    .map(|p| !p.is_empty())
                    .unwrap_or(false),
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
pub fn launch_shortcut(
    id: String,
    run_type: Option<String>,
    state: State<AppState>,
) -> Result<(), String> {
    let (mut effective, bases) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let shortcut = db
            .get_shortcut_by_id(&id)
            .map_err(|e| e.to_string())?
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
    // 历史数据里目标常带一对引号（VStart 导出、复制路径），先剥掉再按相对规则处理，
    // 否则 `"./x.exe"` 既认不出相对前缀，交给 ShellExecute 又会当成文件名的一部分。
    effective.target = crate::paths::strip_wrapping_quotes(&effective.target);
    effective.target = crate::paths::resolve_stored_candidates(&effective.target, &bases);
    if let Some(wd) = effective.work_dir.as_deref() {
        let cleaned = crate::paths::strip_wrapping_quotes(wd);
        effective.work_dir = Some(crate::paths::resolve_stored_candidates(&cleaned, &bases));
    }

    match effective.shortcut_type.as_str() {
        "url" => {
            crate::launcher::open_url(&effective.target)?;
        }
        "folder" | "file" => {
            if let Some(hint) = crate::launcher::missing_target_hint(&effective.target) {
                return Err(hint);
            }
            crate::launcher::open_target(&effective.target)?;
        }
        "application" => {
            launch_application(&effective)?;
        }
        // 音速启动导入的「常用功能」类条目：不是程序，而是系统动作标记
        // （`#ShutDown`、`>1+` …），在 launcher 里等价实现
        "command" => {
            crate::launcher::run_builtin(&effective.target)?;
        }
        // 音速启动自带插件（`!EasyPanel`、`!万年历`），没有可替代的实现，
        // 直接说清楚，而不是给一个 "Unknown shortcut type" 让人摸不着头脑
        "unsupported" => {
            return Err(format!(
                "「{}」是音速启动自带的内置插件，GStart 没有对应功能\n可右键 → 编辑，改成等价的程序或文件夹",
                effective.name
            ));
        }
        _ => {
            return Err(format!(
                "Unknown shortcut type: {}",
                effective.shortcut_type
            ));
        }
    }

    Ok(())
}

fn launch_application(s: &Shortcut) -> Result<(), String> {
    let target = crate::paths::strip_wrapping_quotes(&s.target);
    // 目标不存在时直接说清楚，别让用户去猜 SE_ERR 错误码
    if let Some(hint) = crate::launcher::missing_target_hint(&target) {
        return Err(hint);
    }
    let args = s.args.as_deref().map(str::trim).filter(|a| !a.is_empty());
    let work_dir = s
        .work_dir
        .as_deref()
        .map(crate::paths::strip_wrapping_quotes)
        .filter(|w| !w.is_empty());
    let (verb, maximized) = match s.run_type.as_str() {
        "admin" => (Some("runas"), false),
        "maximized" => (None, true),
        _ => (None, false),
    };

    let attempt = crate::launcher::shell_open(&target, verb, args, work_dir.as_deref(), maximized);
    match attempt {
        Ok(()) => Ok(()),
        // 工作目录多半是原机器的路径：删掉它重试，别因为一个可选字段整个启动失败
        Err(e) if matches!(e.code, 2 | 3) && work_dir.is_some() => {
            crate::launcher::shell_open(&target, verb, args, None, maximized)
                .map_err(|e2| e2.message())
        }
        Err(e) => Err(e.message()),
    }
}

#[tauri::command]
pub fn get_all_shortcuts(state: State<AppState>) -> Result<Vec<Shortcut>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.get_all_shortcuts().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn search_shortcuts(query: String, state: State<AppState>) -> Result<Vec<Shortcut>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.search_shortcuts(&query).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use crate::launcher::normalize_url;

    #[test]
    fn url_without_scheme_gets_https() {
        assert_eq!(normalize_url("www.baidu.com"), "https://www.baidu.com");
        assert_eq!(
            normalize_url("  baidu.com/s?wd=gstart "),
            "https://baidu.com/s?wd=gstart"
        );
    }

    #[test]
    fn url_with_scheme_is_kept() {
        assert_eq!(normalize_url("http://a.com"), "http://a.com");
        assert_eq!(normalize_url("https://a.com"), "https://a.com");
        assert_eq!(normalize_url("file:///C:/x.html"), "file:///C:/x.html");
        assert_eq!(normalize_url("mailto:a@b.com"), "mailto:a@b.com");
    }
}
