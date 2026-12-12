//! 外部程序 / 文件 / 网址的统一启动入口。
//!
//! 为什么不用 `open` crate：它在 Windows 上拼的是
//! `cmd /c start "" "<path>"`，把路径整个塞给 cmd 再解析一次。路径里带引号、
//! `&`、`^`，或者干脆是中文目录时都可能被二次解释；失败时只回一个笼统的
//! `ExitStatus(1)`，用户看到的就只是
//! `Launcher "cmd" " /c" "start" """D:\...""" failed with ExitStatus(1)`，
//! 完全看不出到底哪儿错了。
//!
//! 这里直接调 ShellExecuteW：不经过任何 shell，原生支持中文、空格、长路径，
//! 失败时还能拿到确切的 Win32 错误码，可以翻译成人能看懂的话。

use crate::paths::strip_wrapping_quotes;

/// 启动失败：带回 Win32 错误码和实际使用的目标，便于给出可操作提示。
#[derive(Debug, Clone)]
pub struct LaunchError {
    pub code: i32,
    pub target: String,
    pub work_dir: Option<String>,
}

impl LaunchError {
    /// 翻译成用户能看懂的话，并附上实际尝试的路径。
    pub fn message(&self) -> String {
        let hint = match self.code {
            0 | 2 => "找不到目标文件。可能已被移动/删除，或路径是从别的机器导入的",
            3 => "找不到路径。目标所在目录或工作目录不存在",
            5 => "拒绝访问。可能需要以管理员身份运行，或程序正被其他进程占用",
            26 => "文件被占用或已被移动",
            27 => "文件关联损坏",
            28 => "DDE 操作超时（通常是关联程序无响应）",
            29 => "DDE 操作失败",
            30 => "DDE 忙（关联程序正处理其他请求）",
            31 => "没有可打开该类型文件的关联程序",
            _ => "系统拒绝启动该目标",
        };
        let mut msg = format!("启动失败：{hint}\n目标：{}", self.target);
        if let Some(wd) = self.work_dir.as_deref().filter(|w| !w.is_empty()) {
            msg.push_str(&format!("\n工作目录：{wd}"));
        }
        msg.push_str(&format!("\n（Windows 错误码 {}）", self.code));
        msg.push_str("\n可右键图标 → 编辑 → 浏览… 重新指定目标");
        msg
    }
}

/// 打开路径/程序/网址。`verb` 为空表示用系统默认动作，`args` 原样作为参数串。
#[cfg(target_os = "windows")]
pub fn shell_open(
    target: &str,
    verb: Option<&str>,
    args: Option<&str>,
    work_dir: Option<&str>,
    maximized: bool,
) -> Result<(), LaunchError> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::WindowsAndMessaging::{SW_SHOWMAXIMIZED, SW_SHOWNORMAL};

    let target = strip_wrapping_quotes(target);
    let wide = |s: &str| -> Vec<u16> {
        OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    };

    let target_w = wide(&target);
    let verb_w = verb.map(wide).unwrap_or_default();
    let args_w = args
        .map(|a| a.trim().to_string())
        .filter(|a| !a.is_empty())
        .map(|a| wide(&a))
        .unwrap_or_default();
    let work_w = work_dir
        .map(strip_wrapping_quotes)
        .filter(|w| !w.is_empty())
        .map(|w| wide(&w))
        .unwrap_or_default();
    let show = if maximized {
        SW_SHOWMAXIMIZED
    } else {
        SW_SHOWNORMAL
    };

    let verb_ptr = if verb_w.is_empty() {
        std::ptr::null()
    } else {
        verb_w.as_ptr()
    };
    let args_ptr = if args_w.is_empty() {
        std::ptr::null()
    } else {
        args_w.as_ptr()
    };
    let work_ptr = if work_w.is_empty() {
        std::ptr::null()
    } else {
        work_w.as_ptr()
    };

    let rc = unsafe {
        windows_sys::Win32::UI::Shell::ShellExecuteW(
            std::ptr::null_mut(),
            verb_ptr,
            target_w.as_ptr(),
            args_ptr,
            work_ptr,
            show,
        )
    };

    // HINSTANCE 返回值 <= 32 都是错误码（SE_ERR_*）
    if (rc as isize) > 32 {
        Ok(())
    } else {
        Err(LaunchError {
            code: rc as i32,
            target,
            work_dir: work_dir.map(|w| w.to_string()),
        })
    }
}

#[cfg(not(target_os = "windows"))]
pub fn shell_open(
    target: &str,
    _verb: Option<&str>,
    args: Option<&str>,
    work_dir: Option<&str>,
    _maximized: bool,
) -> Result<(), LaunchError> {
    let target = strip_wrapping_quotes(target);
    let mut cmd = std::process::Command::new(&target);
    if let Some(a) = args {
        cmd.arg(a);
    }
    if let Some(w) = work_dir {
        cmd.current_dir(w);
    }
    cmd.spawn().map(|_| ()).map_err(|e| LaunchError {
        code: e.raw_os_error().unwrap_or(1),
        target,
        work_dir: work_dir.map(|w| w.to_string()),
    })
}

/// 用系统默认方式打开（文件、文件夹、.lnk 都走这里）。
pub fn open_target(target: &str) -> Result<(), String> {
    shell_open(target, Some("open"), None, None, false).map_err(|e| e.message())
}

/// 用户经常只填 `www.baidu.com`，没有协议头时 ShellExecute 会当成文件路径。
pub fn normalize_url(target: &str) -> String {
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

/// 打开网址（自动补协议头）。
pub fn open_url(url: &str) -> Result<(), String> {
    open_target(&normalize_url(url))
}

/// 明显是本地路径却找不到时，提前给出可操作提示。
///
/// 只检查「看起来像路径」的目标：`notepad.exe` 这种靠 PATH 查找的、
/// 带 `%变量%` 或 `shell:` 的、以及网址都不参与，避免误报。
pub fn missing_target_hint(target: &str) -> Option<String> {
    let t = strip_wrapping_quotes(target);
    if t.is_empty()
        || t.contains("://")
        || t.contains('%')
        || t.starts_with("shell:")
        || t.starts_with('#')
        || t.starts_with('!')
        || t.starts_with('>')
    {
        return None;
    }
    let looks_like_path = t.contains('\\') || t.contains('/');
    if !looks_like_path {
        return None;
    }
    if std::path::Path::new(&t).exists() {
        return None;
    }
    Some(format!(
        "启动失败：找不到目标文件\n{t}\n可能已被移动或删除，或路径是从别的机器导入的。\n可右键图标 → 编辑 → 浏览… 重新指定目标"
    ))
}

// ---------------------------------------------------------------- 内置系统动作
//
// 音速启动的「常用功能」里有一批不是程序、而是内部标记的条目：
//   #ShutDown / #ReBoot / #LogOut / #LockMe / #MonitorOff …… 系统动作
//   >1+ / >1- …… 音量增减
//   !EasyPanel / !万年历 …… 它自带的插件窗口
//
// 前三类在 Windows 上都能等价实现，所以导入时照常收下、点击时在这里执行；
// `!` 插件窗口依赖音速启动自己的界面，无法复刻，导入时会明确列出来。

/// 能自己实现的系统动作 → 中文名。认不出来（`!` 插件等）返回 None。
pub fn builtin_label(raw: &str) -> Option<&'static str> {
    let key = raw.trim();
    let names = [
        ("#ShutDown", "关闭计算机"),
        ("#ReBoot", "重启计算机"),
        ("#LogOut", "注销计算机"),
        ("#LockMe", "锁定计算机"),
        ("#MonitorOff", "关闭显示器"),
        (">1+", "音量增加"),
        (">1-", "音量减少"),
    ];
    names
        .iter()
        .find(|(k, _)| key.eq_ignore_ascii_case(k))
        .map(|(_, label)| *label)
}

/// 是不是「能自己实现」的系统动作。
pub fn is_runnable_builtin(raw: &str) -> bool {
    builtin_label(raw).is_some()
}

/// 执行一个内置系统动作。
#[cfg(target_os = "windows")]
pub fn run_builtin(raw: &str) -> Result<(), String> {
    use windows_sys::Win32::System::Shutdown::{
        ExitWindowsEx, LockWorkStation, EWX_FORCEIFHUNG, EWX_LOGOFF, EWX_POWEROFF, EWX_REBOOT,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        keybd_event, KEYEVENTF_KEYUP, VK_VOLUME_DOWN, VK_VOLUME_UP,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SendMessageW, HWND_BROADCAST, SC_MONITORPOWER, WM_SYSCOMMAND,
    };

    let key = raw.trim();
    let Some(label) = builtin_label(key) else {
        return Err(format!(
            "这条是音速启动自带的内置插件（{key}），GStart 没有对应功能。\n\
             可以右键 → 编辑，改成等价的程序或文件夹"
        ));
    };
    // ExitWindowsEx 返回 0 表示被拒绝（组策略、权限、或调用方不是交互式会话）
    let refuse = || format!("{label}失败：系统拒绝了这次调用（可能受组策略或权限限制）");
    let shutdown = |flags: u32| -> Result<(), String> {
        if unsafe { ExitWindowsEx(flags, 0) } == 0 {
            Err(refuse())
        } else {
            Ok(())
        }
    };
    let keypress = |vk: u8| unsafe {
        keybd_event(vk, 0, 0, 0);
        keybd_event(vk, 0, KEYEVENTF_KEYUP, 0);
    };

    match key.to_ascii_lowercase().as_str() {
        "#shutdown" => shutdown(EWX_POWEROFF | EWX_FORCEIFHUNG),
        "#reboot" => shutdown(EWX_REBOOT | EWX_FORCEIFHUNG),
        "#logout" => shutdown(EWX_LOGOFF | EWX_FORCEIFHUNG),
        "#lockme" => {
            if unsafe { LockWorkStation() } == 0 {
                Err(refuse())
            } else {
                Ok(())
            }
        }
        // 广播 WM_SYSCOMMAND/SC_MONITORPOWER(2) 是微软文档里的关屏做法
        "#monitoroff" => {
            unsafe {
                SendMessageW(HWND_BROADCAST, WM_SYSCOMMAND, SC_MONITORPOWER as usize, 2);
            }
            Ok(())
        }
        ">1+" => {
            keypress(VK_VOLUME_UP as u8);
            Ok(())
        }
        ">1-" => {
            keypress(VK_VOLUME_DOWN as u8);
            Ok(())
        }
        _ => Err(format!("暂不支持这个内置动作：{key}")),
    }
}

#[cfg(not(target_os = "windows"))]
pub fn run_builtin(_raw: &str) -> Result<(), String> {
    Err("内置系统动作仅在 Windows 上可用".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn builtin_labels_cover_real_vstart_items() {
        // 音速启动「常用功能」里实际出现的动作标记
        for raw in [
            "#ShutDown",
            "#ReBoot",
            "#LogOut",
            "#LockMe",
            "#MonitorOff",
            ">1+",
            ">1-",
        ] {
            assert!(is_runnable_builtin(raw), "{raw} 应可执行");
            assert!(builtin_label(raw).is_some(), "{raw} 应有中文名");
        }
        // 插件、认不出的标记、普通路径都不该被当成内置动作
        for raw in ["!EasyPanel", "!万年历", ">2+", "#Unknown", "C:\\a.exe", ""] {
            assert!(!is_runnable_builtin(raw), "{raw} 不应可执行");
        }
        // 大小写不该影响匹配
        assert!(is_runnable_builtin("#shutdown"));
    }

    #[test]
    fn normalize_url_adds_scheme() {
        assert_eq!(normalize_url("www.baidu.com"), "https://www.baidu.com");
        assert_eq!(
            normalize_url("  baidu.com/s?wd=x "),
            "https://baidu.com/s?wd=x"
        );
        assert_eq!(normalize_url("http://a.com"), "http://a.com");
        assert_eq!(normalize_url("mailto:a@b.com"), "mailto:a@b.com");
    }

    #[test]
    fn missing_target_hint_only_for_paths() {
        // 系统命令 / 网址 / 变量：不预检，交给 ShellExecute 按 PATH、协议处理
        assert!(missing_target_hint("notepad.exe").is_none());
        assert!(missing_target_hint("https://a.com").is_none());
        assert!(missing_target_hint("%windir%\\notepad.exe").is_none());
        // 带分隔符但不存在：给出可操作提示，且提示里带上原始路径
        let hint =
            missing_target_hint("\"D:\\definitely-missing\\x.exe\"").expect("应判定为缺失目标");
        assert!(hint.contains("D:\\definitely-missing\\x.exe"));
        assert!(hint.contains("重新指定目标"));
    }

    #[test]
    fn missing_target_hint_accepts_existing_file() {
        let dir = std::env::temp_dir().join(format!("gstart-launch-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("a.exe");
        std::fs::write(&file, b"x").unwrap();
        assert!(missing_target_hint(&file.to_string_lossy()).is_none());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn launch_error_message_is_actionable() {
        let err = LaunchError {
            code: 2,
            target: "D:\\a b\\x.exe".to_string(),
            work_dir: Some("D:\\a b".to_string()),
        };
        let msg = err.message();
        assert!(msg.contains("找不到目标文件"));
        assert!(msg.contains("D:\\a b\\x.exe"));
        assert!(msg.contains("错误码 2"));
    }

    /// 真调一次 ShellExecuteW：目标不存在必定失败，借此确认外层引号在进入系统调用前
    /// 已经被剥掉（否则错误里的目标会带着引号，用户照着改还是启动不了）。
    #[cfg(target_os = "windows")]
    #[test]
    fn shell_open_strips_quotes_before_shell_execute() {
        let err = shell_open(
            "\"D:\\definitely-missing-dir\\nope.exe\"",
            None,
            None,
            None,
            false,
        )
        .expect_err("不存在的目标必须失败");
        assert!(err.code > 0, "应带回 Win32 错误码：{err:?}");
        assert!(!err.target.contains('"'), "目标不该带引号：{}", err.target);
    }
}
