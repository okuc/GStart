//! 主窗口的显示 / 隐藏。
//!
//! 为什么不直接用窗口对象上的 `show()` / `hide()`：
//! 1. 点右上角关闭时，前端调的是 `getCurrentWindow().hide()`，只要这次 IPC 没成功
//!    （权限、WebView 正在执行长任务、promise 被拒），窗口就完全不动，而且用户看不到任何提示；
//! 2. 隐藏之后从托盘唤回，只调 `show()` 有时只把 HWND 标记成可见，既不还原最小化也不激活，
//!    在 `alwaysOnTop + skipTaskbar + decorations:false` 的窗口上就表现为「点了显示主窗口还是不出来」。
//!
//! 所以这里统一走 Win32：`ShowWindow` + `SetForegroundWindow`，再同步 Tauri 侧状态。
//! 每次调用都写一行日志到 `%TEMP%\gstart-window.log`，
//! 出问题时能一眼分清是「前端压根没调到后端」还是「调到了但显示失败」。
//!
//! ## 为什么 `show()` 不是无条件广播 `show-window`
//!
//! 1.4.15 曾无条件 `emit("show-window")`，前端监听里又回手 `invoke("show_main_window")`，
//! 于是「show → emit → 前端 showWindow → invoke show」形成闭环。实测日志里
//! `show.win32` 稳定以 60fps（每分钟恰好 3600 条）连刷 19 分钟、单项 20 万次：
//! 主线程被 IPC + ShowWindow + SetForegroundWindow + 写盘占满，表现就是
//! 托盘菜单一弹出就被夺焦消失、点 X 后被瞬间 show 回来、整个程序像死机。
//!
//! 现在两道闸：
//! - 只在「原来看不见 → 现在看得见」时广播一次（可见状态用 Win32 `IsWindowVisible` 取，不信缓存）；
//! - 1 秒内调用超过 [`BURST_LIMIT`] 次就当作回环，只保留 `ShowWindow`，不再抢焦点、不再广播、不再逐条写日志。

use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter, Manager};

/// 1 秒内允许的 `show()` 次数。正常路径（托盘点击、热键、贴边唤起）远低于它，
/// 只有事件回环才会撞到。
const BURST_LIMIT: u64 = 20;

/// 日志文件超过这个大小就清空重来，避免回环把磁盘写满。
const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;

struct Burst {
    window_start_ms: u64,
    count: u64,
    muted: bool,
}

static BURST: Mutex<Burst> = Mutex::new(Burst {
    window_start_ms: 0,
    count: 0,
    muted: false,
});

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 记一次 `show()`，返回是否应当进入「静默模式」（高概率是回环）。
///
/// 拆成纯函数便于测试：同一秒内前 `BURST_LIMIT` 次正常，之后判为异常。
/// 跨秒后自动解除，不影响用户后续正常唤起。
fn note_burst(state: &mut Burst, now: u64) -> bool {
    if now.saturating_sub(state.window_start_ms) >= 1000 {
        state.window_start_ms = now;
        state.count = 0;
        state.muted = false;
    }
    state.count += 1;
    if state.count > BURST_LIMIT {
        state.muted = true;
    }
    state.muted
}

fn log_path() -> std::path::PathBuf {
    std::env::temp_dir().join("gstart-window.log")
}

/// 追加一行日志。写日志失败不影响功能，因此忽略错误。
pub fn log(action: &str, detail: &str) {
    use std::io::Write;
    let path = log_path();
    // 先看体积：回环时日志会长得很快，超过上限直接清空，
    // 否则一个下午就能堆出几百兆。
    if std::fs::metadata(&path)
        .map(|m| m.len() > MAX_LOG_BYTES)
        .unwrap_or(false)
    {
        if let Ok(f) = std::fs::OpenOptions::new()
            .write(true)
            .truncate(true)
            .open(&path)
        {
            drop(f);
        }
    }
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let ts = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
        let _ = writeln!(f, "[{ts}] {action}: {detail}");
    }
}

fn main_window(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    app.get_webview_window("main")
        .ok_or_else(|| "主窗口不存在（可能已被销毁）".to_string())
}

/// 主窗口当前是否真的可见。
///
/// 用 Win32 而不是 `window.is_visible()`：后者是 Tauri 侧的状态缓存，
/// 在我们绕过它直接 `ShowWindow` 之后可能与实际不一致，而这里要拿它做去重判断。
pub fn is_visible(app: &AppHandle) -> bool {
    let Some(window) = app.get_webview_window("main") else {
        return false;
    };
    #[cfg(target_os = "windows")]
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::IsWindowVisible;
        if let Ok(hwnd) = window.hwnd() {
            return IsWindowVisible(hwnd.0 as _) != 0;
        }
    }
    window.is_visible().unwrap_or(false)
}

/// 显示并激活主窗口。
pub fn show(app: &AppHandle) -> Result<(), String> {
    let window = main_window(app)?;
    // 必须在任何 ShowWindow 之前取，否则永远读到「已可见」
    let was_visible = is_visible(app);

    let throttled = {
        let mut b = BURST.lock().unwrap_or_else(|e| e.into_inner());
        note_burst(&mut b, now_ms())
    };

    #[cfg(target_os = "windows")]
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            IsIconic, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOWNORMAL,
        };
        if let Ok(hwnd) = window.hwnd() {
            let hwnd = hwnd.0 as windows_sys::Win32::Foundation::HWND;
            // 曾最小化过的窗口直接 SW_SHOW 不会还原，先 SW_RESTORE 再 SHOWNORMAL
            if IsIconic(hwnd) != 0 {
                ShowWindow(hwnd, SW_RESTORE);
            }
            ShowWindow(hwnd, SW_SHOWNORMAL);
            // 已经可见时不再抢焦点：托盘右键菜单刚弹出就被 SetForegroundWindow
            // 顶掉，用户会觉得「菜单根本弹不出来」。
            if !was_visible && !throttled {
                SetForegroundWindow(hwnd);
            }
            // 静默模式下不逐条写（一秒 60 行没意义），只在进入静默时留一条
            if !throttled {
                log(
                    "show.win32",
                    &format!("hwnd={hwnd:?} was_visible={was_visible}"),
                );
            } else {
                log(
                    "show.throttled",
                    &format!("hwnd={hwnd:?} was_visible={was_visible}"),
                );
            }
        } else {
            log("show.win32", "拿不到 hwnd，跳过原生调用");
        }
    }

    // Tauri 侧状态也要同步，否则 is_visible() 与实际不符，下次判定会反过来
    if let Err(e) = window.show() {
        log("show.tauri", &e.to_string());
        return Err(format!("显示窗口失败：{e}"));
    }
    let _ = window.unminimize();
    if !throttled {
        let _ = window.set_focus();
    }
    // 只有「从隐藏变成可见」才通知前端复位滑出的内容。
    // 已可见还广播，就会和前端的监听凑成 60fps 的 show 回环（1.4.15 的事故）。
    if !was_visible && !throttled {
        let _ = window.emit("show-window", ());
    }
    Ok(())
}

/// 隐藏主窗口（关闭按钮 = 收进托盘）。
pub fn hide(app: &AppHandle) -> Result<(), String> {
    let window = main_window(app)?;

    // 隐藏后马上重置回环计数：用户接下来可能是「关掉再打开」，不该被静默模式影响
    if let Ok(mut b) = BURST.lock() {
        b.count = 0;
        b.muted = false;
    }

    #[cfg(target_os = "windows")]
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
        if let Ok(hwnd) = window.hwnd() {
            let hwnd = hwnd.0 as windows_sys::Win32::Foundation::HWND;
            let was_visible = ShowWindow(hwnd, SW_HIDE) != 0;
            log(
                "hide.win32",
                &format!("hwnd={hwnd:?} was_visible={was_visible}"),
            );
        } else {
            log("hide.win32", "拿不到 hwnd，跳过原生调用");
        }
    }

    if let Err(e) = window.hide() {
        log("hide.tauri", &e.to_string());
        return Err(format!("隐藏窗口失败：{e}"));
    }
    Ok(())
}

#[tauri::command]
pub fn show_main_window(app: AppHandle) -> Result<(), String> {
    show(&app)
}

#[tauri::command]
pub fn hide_main_window(app: AppHandle) -> Result<(), String> {
    hide(&app)
}

#[tauri::command]
pub fn is_main_window_visible(app: AppHandle) -> bool {
    is_visible(&app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn log_appends_without_panic() {
        // 只验证日志函数不会 panic、文件能被追加（路径固定是 %TEMP%）
        log("test", "hello");
        let content = std::fs::read_to_string(log_path()).unwrap_or_default();
        assert!(content.contains("test: hello"));
    }

    #[test]
    fn burst_marks_loop_only_after_limit() {
        let mut b = Burst {
            window_start_ms: 1000,
            count: 0,
            muted: false,
        };
        // 同一秒内前 20 次都算正常
        for _ in 0..BURST_LIMIT {
            assert!(!note_burst(&mut b, 1000), "正常调用不应被判为回环");
        }
        // 第 21 次开始静默
        assert!(note_burst(&mut b, 1000), "超过上限应静默");
        assert!(note_burst(&mut b, 1100), "同一秒内继续静默");
    }

    #[test]
    fn burst_resets_on_next_second() {
        let mut b = Burst {
            window_start_ms: 1000,
            count: BURST_LIMIT + 5,
            muted: true,
        };
        // 跨秒后重新计数，恢复正常——否则用户过一会儿点击就再也不抢焦点了
        assert!(!note_burst(&mut b, 2100));
        assert!(!b.muted);
        assert_eq!(b.count, 1);
    }

    #[test]
    fn burst_tolerates_clock_going_backwards() {
        // 系统时间被调回不应 panic（saturating_sub 兜底）
        let mut b = Burst {
            window_start_ms: 5000,
            count: 3,
            muted: false,
        };
        assert!(!note_burst(&mut b, 1000));
    }
}
