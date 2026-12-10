use tauri::Manager;

#[tauri::command]
pub fn get_cursor_position() -> Result<(i32, i32), String> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;

    unsafe {
        let mut point = POINT { x: 0, y: 0 };
        if GetCursorPos(&mut point) != 0 {
            Ok((point.x, point.y))
        } else {
            Err("Failed to get cursor position".to_string())
        }
    }
}

/// 自动隐藏轮询需要的全部状态，一次 IPC 拿全。
/// 原来前端每 150ms 要发 4 次 invoke（isVisible / 光标 / 窗口位置 / 窗口尺寸），
/// 再叠加 500ms 一次的显示器查询，改成单次调用后 IPC 次数下降约 7 倍。
#[derive(serde::Serialize)]
pub struct WindowRuntimeState {
    pub visible: bool,
    /// 光标位置（物理像素）
    pub cursor_x: i32,
    pub cursor_y: i32,
    /// 窗口位置与尺寸（物理像素）
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    /// 窗口所在显示器的工作区（物理像素）
    pub monitor_x: i32,
    pub monitor_y: i32,
    pub monitor_width: u32,
    pub monitor_height: u32,
}

#[tauri::command]
pub fn get_window_state(app: tauri::AppHandle) -> Result<WindowRuntimeState, String> {
    use windows_sys::Win32::Foundation::{HWND, POINT};
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetCursorPos, GetWindowRect};

    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    let visible = window.is_visible().unwrap_or(false);
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as HWND;

    unsafe {
        let mut point = POINT { x: 0, y: 0 };
        GetCursorPos(&mut point);

        let mut rect = std::mem::zeroed();
        let rect_ok = GetWindowRect(hwnd, &mut rect) != 0;

        let monitor_handle = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut info: MONITORINFO = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        let monitor_ok = GetMonitorInfoW(monitor_handle, &mut info) != 0;

        // 取不到时退回 Tauri 的值，避免返回 0 导致窗口被判定到屏幕外。
        let (x, y, width, height) = if rect_ok {
            (
                rect.left,
                rect.top,
                (rect.right - rect.left) as u32,
                (rect.bottom - rect.top) as u32,
            )
        } else {
            let pos = window.outer_position().map_err(|e| e.to_string())?;
            let size = window.outer_size().map_err(|e| e.to_string())?;
            (pos.x, pos.y, size.width, size.height)
        };

        let (monitor_x, monitor_y, monitor_width, monitor_height) = if monitor_ok {
            let work = info.rcWork;
            (
                work.left,
                work.top,
                (work.right - work.left) as u32,
                (work.bottom - work.top) as u32,
            )
        } else {
            let monitor = window
                .current_monitor()
                .map_err(|e| e.to_string())?
                .ok_or_else(|| "No monitor found".to_string())?;
            let pos = monitor.position();
            let size = monitor.size();
            (pos.x, pos.y, size.width, size.height)
        };

        Ok(WindowRuntimeState {
            visible,
            cursor_x: point.x,
            cursor_y: point.y,
            x,
            y,
            width,
            height,
            monitor_x,
            monitor_y,
            monitor_width,
            monitor_height,
        })
    }
}

#[tauri::command]
pub fn dock_window(
    app: tauri::AppHandle,
    position: String,
) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        // Get cursor position to determine which monitor to dock on
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;
        use windows_sys::Win32::Graphics::Gdi::{
            MonitorFromPoint, GetMonitorInfoW, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        };

        let (work_x, work_y, work_w, work_h) = unsafe {
            let mut point = POINT { x: 0, y: 0 };
            GetCursorPos(&mut point);
            let h_monitor = MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST);
            let mut mi: MONITORINFO = std::mem::zeroed();
            mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            if GetMonitorInfoW(h_monitor, &mut mi) != 0 {
                let work = mi.rcWork;
                (work.left, work.top, (work.right - work.left) as u32, (work.bottom - work.top) as u32)
            } else {
                // Fallback to Tauri's monitor API
                let monitor = window.current_monitor().map_err(|e| e.to_string())?;
                if let Some(m) = monitor {
                    let pos = m.position();
                    let size = m.size();
                    (pos.x, pos.y, size.width, size.height)
                } else {
                    return Err("No monitor found".to_string());
                }
            }
        };

        let win_size = window.outer_size().map_err(|e| e.to_string())?;

        let (x, y) = match position.as_str() {
            "left" => (work_x, work_y),
            "right" => (
                work_x + work_w as i32 - win_size.width as i32,
                work_y,
            ),
            "top" => (work_x, work_y),
            "bottom" => (
                work_x,
                work_y + work_h as i32 - win_size.height as i32,
            ),
            _ => return Err(format!("Invalid position: {}", position)),
        };

        window
            .set_position(tauri::Position::Physical(
                tauri::PhysicalPosition { x, y },
            ))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn set_window_opacity(
    app: tauri::AppHandle,
    opacity: f64,
) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        #[cfg(target_os = "windows")]
        {
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                GetWindowLongPtrW, SetLayeredWindowAttributes, SetWindowLongPtrW,
                GWL_EXSTYLE, LWA_ALPHA, WS_EX_LAYERED,
            };

            // Tauri 使用 windows crate 的 HWND 新类型，windows-sys API 需要裸指针。
            let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
            let clamped = opacity.clamp(0.05, 1.0);
            let alpha = (clamped * 255.0).round() as u8;

            unsafe {
                // 分层窗口是实现整窗透明度的前提；重复设置不会造成副作用。
                // 注意 SetWindowLongPtrW 返回的是「旧值」，旧值为 0 属于正常情况，
                // 不能拿返回值判断失败，真正的失败要看 SetLayeredWindowAttributes。
                let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                if style & WS_EX_LAYERED as isize == 0 {
                    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style | WS_EX_LAYERED as isize);
                }
                if SetLayeredWindowAttributes(hwnd, 0, alpha, LWA_ALPHA) == 0 {
                    return Err("Failed to set window opacity".to_string());
                }
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = opacity;
            // 其他平台暂用前端 CSS 透明度近似实现。
        }
    }
    Ok(())
}

#[tauri::command]
pub fn toggle_auto_hide(
    _app: tauri::AppHandle,
    _enabled: bool,
) -> Result<(), String> {
    // Auto-hide is handled on the frontend side
    Ok(())
}

#[tauri::command]
pub fn toggle_always_on_top(
    app: tauri::AppHandle,
    enabled: bool,
) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.set_always_on_top(enabled).map_err(|e| e.to_string())?;
    }
    Ok(())
}
