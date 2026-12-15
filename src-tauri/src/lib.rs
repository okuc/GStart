mod commands;
mod crypto;
mod db;
mod input_hook;
mod launcher;
mod models;
mod paths;
mod scheduler;
mod window_ctl;

use db::Database;
use std::sync::{Arc, Mutex};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager,
};

pub struct AppState {
    pub db: Arc<Mutex<Database>>,
}

/// 启动失败日志的落盘位置。放在 `%TEMP%`，避免依赖可能已经不可写的数据目录。
fn startup_error_log_path() -> std::path::PathBuf {
    std::env::temp_dir().join("gstart-startup-error.log")
}

/// 把失败原因写到指定文件（返回是否写入成功）。
/// 抽成独立函数是为了可单测——`startup_fatal` 本身会 exit，没法在测试里调用。
fn write_startup_error_log(path: &std::path::Path, what: &str, detail: &str) -> bool {
    std::fs::write(path, format!("{what}\n\n{detail}\n")).is_ok()
}

/// 启动阶段的致命错误：先写日志，再弹系统对话框，最后退出。
///
/// 原先这几步用的是 `expect`，一旦失败进程会直接消失：
/// 装到 `Program Files` 等只读目录（`data/` 建不出来）、或 `gstart.db` 被占用/损坏，
/// 用户看到的只是"双击没反应"，无从判断原因。日志落在 `%TEMP%\gstart-startup-error.log`。
fn startup_fatal(what: &str, detail: &str) -> ! {
    let msg = format!("{what}\n\n{detail}");
    // 弹窗可能被用户直接关掉，先留一份可追溯的记录
    let log = startup_error_log_path();
    write_startup_error_log(&log, what, detail);

    #[cfg(target_os = "windows")]
    {
        const MB_OK: u32 = 0x0000_0000;
        const MB_ICONERROR: u32 = 0x0000_0010;
        // 与 enforce_single_instance 一致：直接 FFI 声明，避免 windows-sys 多版本冲突
        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(
                hwnd: *mut std::ffi::c_void,
                text: *const u16,
                caption: *const u16,
                utype: u32,
            ) -> i32;
        }
        let to_wide = |s: &str| {
            s.encode_utf16()
                .chain(std::iter::once(0))
                .collect::<Vec<u16>>()
        };
        let text = to_wide(&format!("{msg}\n\n日志：{}", log.display()));
        let caption = to_wide("GStart 启动失败");
        unsafe {
            MessageBoxW(
                std::ptr::null_mut(),
                text.as_ptr(),
                caption.as_ptr(),
                MB_OK | MB_ICONERROR,
            );
        }
    }

    std::process::exit(1);
}

/// 单实例检测（Windows 命名互斥体）
/// 如果另一个实例已在运行，则聚焦其窗口并退出当前进程。
fn enforce_single_instance() {
    #[cfg(target_os = "windows")]
    {
        // 直接 FFI 声明（避免 windows-sys 多版本冲突）
        #[link(name = "kernel32")]
        extern "system" {
            fn CreateMutexW(
                lpMutexAttributes: *const std::ffi::c_void,
                bInitialOwner: i32,
                lpName: *const u16,
            ) -> isize;
            fn CloseHandle(hObject: isize) -> i32;
            fn GetLastError() -> u32;
        }
        #[link(name = "user32")]
        extern "system" {
            fn FindWindowW(lpClassName: *const u16, lpWindowName: *const u16) -> isize;
            fn ShowWindow(hWnd: isize, nCmdShow: i32) -> i32;
            fn SetForegroundWindow(hWnd: isize) -> i32;
        }

        const ERROR_ALREADY_EXISTS: u32 = 183;
        const SW_RESTORE: i32 = 9;

        // 全局命名互斥体，跨所有用户会话唯一
        let mutex_name: Vec<u16> = "Global\\GStart-SingleInstance"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let mutex = unsafe { CreateMutexW(std::ptr::null(), 0, mutex_name.as_ptr()) };
        if mutex == 0 {
            return; // 互斥体创建失败，不阻塞启动
        }
        if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
            unsafe { CloseHandle(mutex) };

            // 按窗口标题查找（tauri.conf.json 中 window title = "极速启动"）
            let title: Vec<u16> = "极速启动\0".encode_utf16().collect();
            let hwnd = unsafe { FindWindowW(std::ptr::null(), title.as_ptr()) };
            if hwnd != 0 {
                unsafe {
                    ShowWindow(hwnd, SW_RESTORE);
                    SetForegroundWindow(hwnd);
                }
            }
            std::process::exit(0);
        }
        // 不关闭 mutex handle —— 进程退出时 OS 自动回收
    }
    #[cfg(not(target_os = "windows"))]
    {
        // macOS / Linux 暂不处理（可通过 pid 文件等方式）
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 单实例检测：必须在所有 Tauri 初始化之前执行
    enforce_single_instance();

    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            // 初始化数据库 - 存放在exe同目录，方便做成绿色软件
            let exe_path = std::env::current_exe()
                .unwrap_or_else(|e| startup_fatal("无法获取程序自身路径。", &e.to_string()));
            let app_dir = exe_path
                .parent()
                .unwrap_or_else(|| startup_fatal("无法定位程序所在目录。", "路径异常"));
            let data_dir = app_dir.join("data");
            std::fs::create_dir_all(&data_dir).unwrap_or_else(|e| {
                startup_fatal(
                    &format!("无法创建数据目录：\n{}", data_dir.display()),
                    &format!(
                        "{e}\n\n若程序安装在 Program Files 等受保护目录，\
                         请把它放到有写权限的目录（便携使用），或以管理员身份运行。"
                    ),
                )
            });

            let db_path = data_dir.join("gstart.db");

            // 上次选择“恢复备份”时留下的文件，在打开数据库前替换
            let pending = data_dir.join("restore-pending.db");
            if pending.is_file() {
                let _ = std::fs::copy(&pending, &db_path);
                let _ = std::fs::remove_file(&pending);
            }

            let db = Database::open(&db_path).unwrap_or_else(|e| {
                startup_fatal(
                    &format!("无法打开数据库：\n{}", db_path.display()),
                    &format!("{e}\n\n若该文件已损坏，可从 data/backups/ 中的快照恢复。"),
                )
            });
            crate::commands::system::auto_backup_on_start(&db);
            let db = Arc::new(Mutex::new(db));

            app.manage(AppState { db: db.clone() });

            // 启动任务调度器
            let sched = scheduler::Scheduler::new(db);
            sched.start();

            // 初始化鼠标钩子
            input_hook::init(app.handle().clone());

            // 创建托盘菜单
            let show_item = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
            let hide_item = MenuItem::with_id(app, "hide", "隐藏主窗口", true, None::<&str>)?;
            let separator1 = PredefinedMenuItem::separator(app)?;
            let settings_item = MenuItem::with_id(app, "settings", "设置", true, None::<&str>)?;
            let skin_item = MenuItem::with_id(app, "skin", "皮肤管理", true, None::<&str>)?;
            let hotkey_item = MenuItem::with_id(app, "hotkey", "热键设置", true, None::<&str>)?;
            let plugin_item = MenuItem::with_id(app, "plugin", "插件管理", true, None::<&str>)?;
            let separator2 = PredefinedMenuItem::separator(app)?;
            let about_item = MenuItem::with_id(app, "about", "关于", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;

            let menu = Menu::with_items(
                app,
                &[
                    &show_item,
                    &hide_item,
                    &separator1,
                    &settings_item,
                    &skin_item,
                    &hotkey_item,
                    &plugin_item,
                    &separator2,
                    &about_item,
                    &quit_item,
                ],
            )?;

            // 创建托盘图标（id 固定为 main，供 set_tray_visible 定位）
            let _tray = TrayIconBuilder::with_id("main")
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .tooltip("极速启动 - GStart")
                .on_tray_icon_event(|tray, event| {
                    match event {
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } => {
                            // 左键点击显示/隐藏主窗口。
                            // 可见性用 Win32 原始状态判断：Tauri 的 is_visible() 是缓存，
                            // 与我们直接 ShowWindow 的结果可能对不上，会导致 toggle 反向。
                            let app = tray.app_handle();
                            let visible = window_ctl::is_visible(app);
                            let result = if visible {
                                window_ctl::hide(app)
                            } else {
                                window_ctl::show(app)
                            };
                            if let Err(e) = result {
                                window_ctl::log("tray.toggle", &e);
                            }
                        }
                        _ => {}
                    }
                })
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Err(e) = window_ctl::show(app) {
                            window_ctl::log("tray.show", &e);
                        }
                    }
                    "hide" => {
                        if let Err(e) = window_ctl::hide(app) {
                            window_ctl::log("tray.hide", &e);
                        }
                    }
                    "settings" | "skin" | "hotkey" | "plugin" | "about" => {
                        if let Err(e) = window_ctl::show(app) {
                            window_ctl::log("tray.dialog", &e);
                        }
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.emit("open-dialog", event.id.as_ref());
                        }
                    }
                    "quit" => {
                        input_hook::shutdown();
                        app.exit(0);
                    }
                    _ => {}
                })
                .build(app)?;

            // 按配置决定是否显示托盘图标（关闭后仍可用热键唤出窗口）
            let tray_visible = {
                let state = app.state::<AppState>();
                let db = state.db.lock().map_err(|e| e.to_string())?;
                db.get_config("showInTray")
                    .ok()
                    .flatten()
                    .map(|v| v != "false")
                    .unwrap_or(true)
            };
            let _ = _tray.set_visible(tray_visible);

            Ok(())
        })
        // 关闭按钮 = 收进托盘，而不是退出进程（托盘菜单里的“退出”才是真退出）。
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if let Err(e) = window_ctl::hide(window.app_handle()) {
                    window_ctl::log("close.requested", &e);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::shortcuts::get_shortcuts,
            commands::shortcuts::create_shortcut,
            commands::shortcuts::update_shortcut,
            commands::shortcuts::delete_shortcut,
            commands::shortcuts::launch_shortcut,
            commands::shortcuts::search_shortcuts,
            commands::shortcuts::get_all_shortcuts,
            commands::icons::extract_icon,
            commands::icons::refresh_all_icons,
            commands::icons::count_file_icons,
            commands::icons::extract_file_icon,
            commands::favicon::fetch_favicon,
            commands::importer::get_scan_roots,
            commands::importer::scan_shortcut_source,
            commands::importer::scan_shortcut_folder,
            commands::login::launch_login_shortcut,
            commands::groups::get_groups,
            commands::groups::create_group,
            commands::groups::update_group,
            commands::groups::delete_group,
            commands::config::get_config,
            commands::config::set_config,
            paths::resolve_target_path,
            paths::open_file_location,
            paths::to_relative_path,
            commands::hotkeys::get_hotkeys,
            commands::hotkeys::create_hotkey,
            commands::hotkeys::update_hotkey,
            commands::hotkeys::delete_hotkey,
            commands::hotkeys::register_mouse_hotkey,
            commands::hotkeys::unregister_mouse_hotkey,
            commands::hotkeys::start_mouse_capture,
            commands::hotkeys::stop_mouse_capture,
            commands::tasks::get_tasks,
            commands::tasks::create_task,
            commands::tasks::update_task,
            commands::tasks::delete_task,
            commands::window::get_window_state,
            commands::window::dock_window,
            commands::window::set_window_opacity,
            commands::window::toggle_always_on_top,
            commands::system::system_command,
            commands::system::exit_app,
            commands::system::set_tray_visible,
            window_ctl::show_main_window,
            window_ctl::hide_main_window,
            window_ctl::is_main_window_visible,
            commands::system::backup_now,
            commands::system::list_backups,
            commands::system::restore_backup,
            commands::system::set_autostart,
            commands::system::get_autostart,
            commands::system::export_data,
            commands::system::import_data,
            commands::skins::list_skin_packs,
            commands::skins::save_skin_pack,
            commands::skins::import_skin_pack,
            commands::skins::download_skin_pack,
            commands::skins::delete_skin_pack,
            commands::skins::export_skin_text,
            commands::skins::skin_pack_version,
            commands::update::check_update,
            commands::update::app_version,
            commands::vstart::detect_vstart,
            commands::vstart::preview_vstart,
            commands::vstart::import_vstart,
            commands::tabs::get_tabs,
            commands::tabs::create_tab,
            commands::tabs::update_tab,
            commands::tabs::delete_tab,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_error_log_keeps_what_and_detail() {
        let path = std::env::temp_dir().join("gstart-test-startup-log.txt");
        let ok =
            write_startup_error_log(&path, "无法创建数据目录", "Access is denied. (os error 5)");
        assert!(ok, "日志应写入成功");

        let text = std::fs::read_to_string(&path).expect("日志应可读");
        assert!(text.contains("无法创建数据目录"));
        assert!(text.contains("os error 5"));
        // 标题与详情之间要有空行，方便直接贴给用户看
        assert!(text.contains("\n\n"));

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn startup_error_log_reports_failure_on_bad_path() {
        // 指向一个不存在的目录，写入应失败而不是 panic
        let path = std::env::temp_dir()
            .join("gstart-no-such-dir-9f3a")
            .join("x.txt");
        assert!(!write_startup_error_log(&path, "t", "d"));
    }

    #[test]
    fn startup_error_log_path_is_in_temp() {
        let p = startup_error_log_path();
        assert_eq!(p.file_name().unwrap(), "gstart-startup-error.log");
        assert!(p.starts_with(std::env::temp_dir()));
    }
}
