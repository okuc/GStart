use serde_json::json;
use std::process::Command;
use tauri::Manager;

#[tauri::command]
pub fn system_command(app: tauri::AppHandle, action: String) -> Result<(), String> {
    match action.as_str() {
        "lock" => {
            #[cfg(target_os = "windows")]
            {
                Command::new("rundll32.exe")
                    .args(["user32.dll,LockWorkStation"])
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
        }
        "shutdown" => {
            #[cfg(target_os = "windows")]
            {
                Command::new("shutdown")
                    .args(["/s", "/t", "0"])
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
        }
        "restart" => {
            #[cfg(target_os = "windows")]
            {
                Command::new("shutdown")
                    .args(["/r", "/t", "0"])
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
        }
        "logoff" => {
            #[cfg(target_os = "windows")]
            {
                Command::new("shutdown")
                    .args(["/l"])
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
        }
        "sleep" => {
            #[cfg(target_os = "windows")]
            {
                Command::new("rundll32.exe")
                    .args(["powrprof.dll,SetSuspendState", "0,1,0"])
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
        }
        "hibernate" => {
            #[cfg(target_os = "windows")]
            {
                Command::new("shutdown")
                    .args(["/h"])
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
        }
        "task_manager" => {
            #[cfg(target_os = "windows")]
            {
                Command::new("taskmgr.exe")
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
        }
        "control_panel" => {
            #[cfg(target_os = "windows")]
            {
                Command::new("control.exe")
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
        }
        "empty_recycle_bin" => {
            #[cfg(target_os = "windows")]
            {
                use tauri::Emitter;
                use windows_sys::Win32::UI::Shell::{
                    SHEmptyRecycleBinW, SHERB_NOCONFIRMATION, SHERB_NOPROGRESSUI, SHERB_NOSOUND,
                };
                // 回收站条目很多时 SHEmptyRecycleBinW 可能跑很久。放到后台线程执行，
                // 避免占住 Tauri 的命令通道让前端一直 await、表现为「点了没反应」。
                // 进度反馈交给前端 toast（前端点击时立即提示、完成后由事件通知结果）。
                let app = app.clone();
                std::thread::spawn(move || {
                    let result = unsafe {
                        SHEmptyRecycleBinW(
                            std::ptr::null_mut(),
                            std::ptr::null(),
                            SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND,
                        )
                    };
                    let payload = if result == 0 {
                        serde_json::json!({ "ok": true })
                    } else {
                        serde_json::json!({ "ok": false, "error": format!("HRESULT {result}") })
                    };
                    let _ = app.emit("system-command-result", payload);
                });
            }
            #[cfg(not(target_os = "windows"))]
            {
                let _ = &app;
            }
        }
        "screenshot" => {
            #[cfg(target_os = "windows")]
            {
                // 使用系统自带 .NET 截图，保存到“图片”目录后自动打开。
                let script = r#"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bitmap = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$path = Join-Path ([Environment]::GetFolderPath('MyPictures')) ("GStart_" + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.png')
$bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose()
$bitmap.Dispose()
"#;
                Command::new("powershell.exe")
                    .args([
                        "-NoProfile",
                        "-NonInteractive",
                        "-WindowStyle",
                        "Hidden",
                        "-Command",
                        script,
                    ])
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
        }
        "volume_up" | "volume_down" | "volume_mute" => {
            #[cfg(target_os = "windows")]
            {
                use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
                    keybd_event, KEYEVENTF_KEYUP, VK_VOLUME_DOWN, VK_VOLUME_MUTE, VK_VOLUME_UP,
                };
                let key = match action.as_str() {
                    "volume_up" => VK_VOLUME_UP,
                    "volume_down" => VK_VOLUME_DOWN,
                    _ => VK_VOLUME_MUTE,
                } as u8;
                unsafe {
                    keybd_event(key, 0, 0, 0);
                    keybd_event(key, 0, KEYEVENTF_KEYUP, 0);
                }
            }
        }
        "trim_memory" => {
            #[cfg(target_os = "windows")]
            {
                use windows_sys::Win32::System::Threading::{
                    GetCurrentProcess, SetProcessWorkingSetSize,
                };
                // 把本进程的工作集交还系统；-1 表示由系统决定大小
                let ok = unsafe {
                    SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX)
                };
                if ok == 0 {
                    return Err("释放内存失败".to_string());
                }
            }
        }
        _ => return Err(format!("Unknown action: {}", action)),
    }
    Ok(())
}

/// 真正退出应用（托盘菜单和主菜单的“退出”都走这里），确保鼠标钩子被清理。
#[tauri::command]
pub fn exit_app(app: tauri::AppHandle) {
    crate::input_hook::shutdown();
    app.exit(0);
}

/// 显示/隐藏托盘图标。关闭后热键与中键唤出仍然有效。
#[tauri::command]
pub fn set_tray_visible(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let tray = app
        .tray_by_id("main")
        .ok_or_else(|| "托盘图标未初始化".to_string())?;
    tray.set_visible(enabled).map_err(|e| e.to_string())
}

/// 开机自启：写入 HKCU\...\CurrentVersion\Run，绿色软件不写计划任务、不需要管理员权限。
#[tauri::command]
pub fn set_autostart(enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::System::Registry::{
            RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
            KEY_SET_VALUE, REG_OPTION_NON_VOLATILE, REG_SZ,
        };

        const ERROR_FILE_NOT_FOUND: u32 = 2;
        let subkey: Vec<u16> = "Software\\Microsoft\\Windows\\CurrentVersion\\Run\0"
            .encode_utf16()
            .collect();
        let value_name: Vec<u16> = "GStart\0".encode_utf16().collect();

        unsafe {
            let mut key: HKEY = std::ptr::null_mut();
            let status = RegCreateKeyExW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                0,
                std::ptr::null(),
                REG_OPTION_NON_VOLATILE,
                KEY_SET_VALUE,
                std::ptr::null(),
                &mut key,
                std::ptr::null_mut(),
            );
            if status != 0 {
                return Err(format!("无法打开注册表自启项 (code {status})"));
            }

            let result = if enabled {
                let exe = std::env::current_exe().map_err(|e| e.to_string())?;
                let cmd = format!("\"{}\"", exe.display());
                let data: Vec<u16> = cmd.encode_utf16().chain(std::iter::once(0)).collect();
                RegSetValueExW(
                    key,
                    value_name.as_ptr(),
                    0,
                    REG_SZ,
                    data.as_ptr() as *const u8,
                    (data.len() * 2) as u32,
                )
            } else {
                RegDeleteValueW(key, value_name.as_ptr())
            };
            RegCloseKey(key);

            // 关闭时值本来就不存在（code 2）不算失败。
            if result != 0 && !(result == ERROR_FILE_NOT_FOUND && !enabled) {
                return Err(format!("写入开机自启失败 (code {result})"));
            }
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enabled;
        Err("开机自启目前仅支持 Windows".to_string())
    }
}

/// 查询开机自启是否已开启（只认指向当前 exe 的项，避免误报）。
#[tauri::command]
pub fn get_autostart() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::System::Registry::{
            RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE,
        };

        let subkey: Vec<u16> = "Software\\Microsoft\\Windows\\CurrentVersion\\Run\0"
            .encode_utf16()
            .collect();
        let value_name: Vec<u16> = "GStart\0".encode_utf16().collect();

        unsafe {
            let mut key: HKEY = std::ptr::null_mut();
            let status = RegOpenKeyExW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                0,
                KEY_QUERY_VALUE,
                &mut key,
            );
            if status != 0 {
                return Ok(false);
            }

            let mut buf = vec![0u8; 2048];
            let mut size = buf.len() as u32;
            let mut kind = 0u32;
            let status = RegQueryValueExW(
                key,
                value_name.as_ptr(),
                std::ptr::null(),
                &mut kind,
                buf.as_mut_ptr(),
                &mut size,
            );
            RegCloseKey(key);
            if status != 0 {
                return Ok(false);
            }

            let units: Vec<u16> = buf[..size as usize]
                .chunks_exact(2)
                .map(|c| u16::from_le_bytes([c[0], c[1]]))
                .take_while(|c| *c != 0)
                .collect();
            let stored = String::from_utf16_lossy(&units);
            let stored = stored.trim().trim_matches('"').to_string();
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let current = exe.display().to_string();
            Ok(stored.eq_ignore_ascii_case(&current))
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

/// 导出全部数据。几百条快捷方式带着图标（每条几十 KB），序列化后可能好几 MB，
/// 同步执行会把 UI 线程占住几秒，所以下沉到后台线程。
#[tauri::command]
pub async fn export_data(app: tauri::AppHandle) -> Result<String, String> {
    crate::commands::offload(move || export_data_blocking(app)).await
}

fn export_data_blocking(app: tauri::AppHandle) -> Result<String, String> {
    let state = app.state::<crate::AppState>();
    let db = state.db.lock().map_err(|e| e.to_string())?;

    let shortcuts = db.get_all_shortcuts().map_err(|e| e.to_string())?;
    let groups = db.get_all_groups().map_err(|e| e.to_string())?;
    let hotkeys = db.get_all_hotkeys().map_err(|e| e.to_string())?;
    let tasks = db.get_all_tasks().map_err(|e| e.to_string())?;
    let tabs = db.get_all_tabs().map_err(|e| e.to_string())?;
    let config: std::collections::BTreeMap<String, String> = db
        .get_all_config_entries()
        .map_err(|e| e.to_string())?
        .into_iter()
        .collect();

    let data = json!({
        "version": "1.2",
        "shortcuts": shortcuts,
        "groups": groups,
        "hotkeys": hotkeys,
        "tasks": tasks,
        "tabs": tabs,
        "config": config,
    });

    serde_json::to_string_pretty(&data).map_err(|e| e.to_string())
}

/// 导入数据：解析大 JSON + 整库事务写入，同样放后台线程。
#[tauri::command]
pub async fn import_data(app: tauri::AppHandle, json_text: String) -> Result<usize, String> {
    crate::commands::offload(move || import_data_blocking(app, json_text)).await
}

fn import_data_blocking(app: tauri::AppHandle, json_text: String) -> Result<usize, String> {
    let state = app.state::<crate::AppState>();
    let db = state.db.lock().map_err(|e| e.to_string())?;

    let data: serde_json::Value =
        serde_json::from_str(&json_text).map_err(|e| format!("Invalid backup file: {e}"))?;
    if !data.is_object() {
        return Err("Invalid backup file: root must be an object".to_string());
    }
    // import_all 内部使用事务：解析失败或任一条写入失败都会整体回滚。
    db.import_all(&data)
        .map_err(|e| format!("Import failed: {e}"))
}

// ========== 数据备份 ==========

pub fn data_dir() -> Result<std::path::PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = exe
        .parent()
        .ok_or_else(|| "无法定位程序目录".to_string())?
        .join("data");
    Ok(dir)
}

fn backup_dir() -> Result<std::path::PathBuf, String> {
    let dir = data_dir()?.join("backups");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// 只保留最近 7 份（文件名按日期排序，天然有序）
fn prune_backups(dir: &std::path::Path, keep: usize) {
    let mut files: Vec<_> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().map(|e| e == "db").unwrap_or(false))
        .collect();
    files.sort();
    while files.len() > keep {
        let oldest = files.remove(0);
        let _ = std::fs::remove_file(oldest);
    }
}

/// 用 SQLite 的 VACUUM INTO 做一致性快照（数据库打开状态下也安全）
pub fn write_backup(
    db: &crate::db::Database,
    dir: &std::path::Path,
    name: &str,
) -> Result<std::path::PathBuf, String> {
    let target = dir.join(name);
    let temp = dir.join(format!("{name}.tmp"));
    let _ = std::fs::remove_file(&temp);
    db.backup_to(&temp).map_err(|e| e.to_string())?;
    std::fs::rename(&temp, &target).map_err(|e| e.to_string())?;
    Ok(target)
}

/// 启动时按天自动备份：同一天已有备份就跳过。
pub fn auto_backup_on_start(db: &crate::db::Database) {
    let enabled = db
        .get_config("autoBackup")
        .ok()
        .flatten()
        .map(|v| v != "false")
        .unwrap_or(true);
    if !enabled {
        return;
    }
    let Ok(dir) = backup_dir() else { return };
    let name = format!("gstart-{}.db", chrono::Local::now().format("%Y%m%d"));
    if dir.join(&name).exists() {
        return;
    }
    if write_backup(db, &dir, &name).is_ok() {
        prune_backups(&dir, 7);
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub modified: i64,
}

#[tauri::command]
pub fn backup_now(state: tauri::State<crate::AppState>) -> Result<BackupInfo, String> {
    let dir = backup_dir()?;
    let name = format!(
        "gstart-{}-{}.db",
        chrono::Local::now().format("%Y%m%d"),
        chrono::Local::now().format("%H%M%S")
    );
    let path = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        write_backup(&db, &dir, &name)?
    };
    prune_backups(&dir, 7);
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    Ok(BackupInfo {
        name,
        path: path.to_string_lossy().to_string(),
        size: meta.len(),
        modified: chrono::Local::now().timestamp(),
    })
}

#[tauri::command]
pub fn list_backups() -> Result<Vec<BackupInfo>, String> {
    let dir = backup_dir()?;
    let mut items: Vec<BackupInfo> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter(|e| e.path().extension().map(|x| x == "db").unwrap_or(false))
        .map(|e| {
            let path = e.path();
            let meta = e.metadata().ok();
            let modified = meta
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            BackupInfo {
                name: path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .to_string(),
                path: path.to_string_lossy().to_string(),
                size: meta.map(|m| m.len()).unwrap_or(0),
                modified,
            }
        })
        .collect();
    items.sort_by(|a, b| b.modified.cmp(&a.modified));
    Ok(items)
}

/// 恢复：把备份复制成待恢复文件，重启后由启动流程替换数据库。
#[tauri::command]
pub fn restore_backup(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let src = std::path::Path::new(&path);
    if !src.is_file() {
        return Err("备份文件不存在".to_string());
    }
    let pending = data_dir()?.join("restore-pending.db");
    std::fs::copy(src, &pending).map_err(|e| e.to_string())?;
    app.restart();
}
