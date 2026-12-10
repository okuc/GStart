use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter};
use windows_sys::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

static MOUSE_HOTKEYS: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static HOOK_THREAD_ID: OnceLock<u32> = OnceLock::new();
static SHUTDOWN: AtomicBool = AtomicBool::new(false);

pub fn init(app_handle: AppHandle) {
    SHUTDOWN.store(false, Ordering::SeqCst);
    MOUSE_HOTKEYS.set(Mutex::new(HashMap::new())).ok();
    APP_HANDLE.set(app_handle).ok();

    std::thread::spawn(|| unsafe {
        let thread_id = windows_sys::Win32::System::Threading::GetCurrentThreadId();
        let _ = HOOK_THREAD_ID.set(thread_id);
        install_mouse_hook();
    });
}

pub fn shutdown() {
    if SHUTDOWN.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(map) = MOUSE_HOTKEYS.get() {
        if let Ok(mut m) = map.lock() {
            m.clear();
        }
    }
    if let Some(&tid) = HOOK_THREAD_ID.get() {
        unsafe {
            PostThreadMessageW(tid, WM_QUIT, 0, 0);
        }
    }
}

pub fn register_combo(combo: &str, hotkey_id: &str) {
    if let Some(map) = MOUSE_HOTKEYS.get() {
        if let Ok(mut m) = map.lock() {
            m.insert(combo.to_string(), hotkey_id.to_string());
        }
    }
}

pub fn unregister_combo(combo: &str) {
    if let Some(map) = MOUSE_HOTKEYS.get() {
        if let Ok(mut m) = map.lock() {
            m.remove(combo);
        }
    }
}

unsafe extern "system" fn mouse_hook_proc(
    n_code: i32,
    w_param: WPARAM,
    l_param: LPARAM,
) -> LRESULT {
    if SHUTDOWN.load(Ordering::SeqCst) {
        return CallNextHookEx(std::ptr::null_mut(), n_code, w_param, l_param);
    }
    if n_code >= 0 {
        let msg = w_param as u32;
        if msg == WM_MBUTTONDOWN || msg == WM_XBUTTONDOWN {
            let msll = &*(l_param as *const MSLLHOOKSTRUCT);

            let mut parts = Vec::new();
            if GetAsyncKeyState(VK_CONTROL as i32) as u32 & 0x8000 != 0 {
                parts.push("Ctrl");
            }
            if GetAsyncKeyState(VK_MENU as i32) as u32 & 0x8000 != 0 {
                parts.push("Alt");
            }
            if GetAsyncKeyState(VK_SHIFT as i32) as u32 & 0x8000 != 0 {
                parts.push("Shift");
            }

            let button = if msg == WM_MBUTTONDOWN {
                "Middle"
            } else {
                let xbutton = ((msll.mouseData >> 16) & 0xFFFF) as u16;
                if xbutton == XBUTTON1 {
                    "X1"
                } else if xbutton == XBUTTON2 {
                    "X2"
                } else {
                    return CallNextHookEx(std::ptr::null_mut(), n_code, w_param, l_param);
                }
            };

            parts.push(button);
            let combo = parts.join("+");

            if let Some(map) = MOUSE_HOTKEYS.get() {
                if let Ok(m) = map.lock() {
                    if let Some(hotkey_id) = m.get(&combo) {
                        if let Some(app) = APP_HANDLE.get() {
                            let _ = app.emit("mouse-hotkey-triggered", hotkey_id.clone());
                        }
                        return 1;
                    }
                }
            }
        }
    }
    CallNextHookEx(std::ptr::null_mut(), n_code, w_param, l_param)
}

unsafe fn install_mouse_hook() {
    let h_module = GetModuleHandleW(std::ptr::null());
    let hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook_proc), h_module, 0);
    if hook.is_null() {
        eprintln!("Failed to install mouse hook");
        return;
    }

    let mut msg = std::mem::zeroed::<MSG>();
    while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    UnhookWindowsHookEx(hook);
}
