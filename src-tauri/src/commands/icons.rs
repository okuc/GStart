//! 图标提取：从可执行文件、快捷方式、文件夹或任意文件提取图标，
//! 返回可直接用于 <img src> 的 PNG data URL（存进数据库的 iconCache 字段）。
//!
//! 实现要点（Windows）：
//! 1. `SHGetFileInfoW` 拿到 HICON（.lnk / 文件夹走系统关联图标）；
//! 2. `GetIconInfo` 拆出颜色位图 hbmColor 和掩码位图 hbmMask；
//! 3. 用 `GetObjectW` 读位图真实尺寸（高 DPI 下不一定是 32x32）；
//! 4. `GetDIBits` 读颜色位图（自底向上 BGRA）；
//! 5. 若颜色位图没有 alpha 通道，则用掩码位图补 alpha（bit=1 表示透明）；
//! 6. 转成 top-down RGBA，编码为 PNG，再 base64 成 data URL。
//!
//! 另外提供 `ExtractIconExW` 版本，可按序号取出 EXE/DLL 内的指定图标。
//!
//! 注意：像素必须在释放 GDI 句柄前复制出来，否则会读到已释放的 DIB 内存（访问冲突）。

use base64::Engine;
use image::{ImageEncoder, RgbaImage};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};

/// 位图尺寸读取失败时的兜底值
const FALLBACK_SIZE: i32 = 32;

pub(crate) fn encode_png_data_url(
    rgba: Vec<u8>,
    width: u32,
    height: u32,
) -> Result<String, String> {
    let image = RgbaImage::from_raw(width, height, rgba)
        .ok_or_else(|| "Invalid icon buffer".to_string())?;
    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(
            image.as_raw(),
            width,
            height,
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|e| e.to_string())?;
    Ok(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&png)
    ))
}

#[tauri::command]
pub fn extract_icon(path: &str) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        if path.trim().is_empty() {
            return Err("Empty path".to_string());
        }
        // 目标可能只写了程序名（`calc.exe`、`devmgmt.msc`、`msconfig`）：ShellExecute
        // 能按 System32 / PATH / App Paths 启动它，但按路径取图标必然为空。
        // 这里先还原成真实文件；找不到就仍按原样走，报错信息不变。
        let resolved = crate::paths::resolve_command_path(path);
        let real = resolved.as_deref().unwrap_or(path);
        let handle = sh_get_icon(real)?;
        let result = unsafe { hicon_to_png(handle) };
        unsafe {
            windows_sys::Win32::UI::WindowsAndMessaging::DestroyIcon(handle);
        }
        result
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Err("Icon extraction is only supported on Windows".to_string())
    }
}

/// 批量刷新图标的结果。只回传计数，图标本体直接写库，避免把几 MB 的 data URL 走一遍 IPC。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefreshIconsReport {
    pub total: usize,
    pub updated: usize,
    pub failed: usize,
    /// 网址、内置命令等不参与本地图标提取的条目
    pub skipped: usize,
    /// 其中来自音速启动图标缓存的数量（目标已失效也补上了）
    pub from_cache: usize,
    /// 缓存读不到时的说明（典型是音速启动还开着、独占着 VIcon.VDB）。
    /// 只在「有提取失败的条目、本来能靠缓存补」时才给出，避免空话。
    pub cache_note: Option<String>,
}

/// 判断一条快捷方式是否值得重新提取图标，并返回解析后的真实路径。
/// 网址/内置命令跳过；相对路径按候选基准目录还原后再交给图标提取。
fn refresh_target(shortcut_type: &str, target: &str, bases: &[String]) -> Option<String> {
    if shortcut_type == "url" || shortcut_type == "unsupported" {
        return None;
    }
    let target = target.trim();
    if target.is_empty()
        || target.contains("://")
        || target.starts_with('#')
        || target.starts_with('!')
        || target.starts_with('>')
    {
        return None;
    }
    Some(crate::paths::resolve_stored_candidates(target, bases))
}

/// 是否已有一轮批量提取在跑。两百多个图标逐个读 Shell 图标可能几十秒，
/// 期间再点一次只会互相抢 GDI/磁盘，所以直接拦住。
static REFRESHING: AtomicBool = AtomicBool::new(false);

/// 重新提取所有本地快捷方式的图标。
///
/// 关键：这是**耗时操作**，必须放到后台线程。
/// Tauri 的同步命令是在 WebView 的 IPC 线程（也就是 UI 线程）上直接执行的，
/// 几百个图标逐个 `SHGetFileInfoW` 会把消息循环堵死——表现就是
/// 「右上角 X 点不动」「托盘菜单点了不显示窗口」「整个窗口像死了」。
/// 改成 async + spawn_blocking 后，UI 线程始终能处理窗口与托盘事件。
///
/// 另外每处理一批就 emit 一次进度，前端可以显示 N/总数。
#[tauri::command]
pub async fn refresh_all_icons(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::AppState>,
) -> Result<RefreshIconsReport, String> {
    if REFRESHING.swap(true, Ordering::SeqCst) {
        return Err("图标正在重新提取中，请等本轮结束".to_string());
    }
    let db = state.db.clone();
    let task =
        tauri::async_runtime::spawn_blocking(move || refresh_all_icons_blocking(&db, Some(&app)));
    let result = task.await;
    REFRESHING.store(false, Ordering::SeqCst);
    match result {
        Ok(report) => report,
        Err(e) => Err(format!("批量提取图标的后台线程异常：{e}")),
    }
}

/// 真正的批量提取逻辑（阻塞版，只应在后台线程调用）。
fn refresh_all_icons_blocking(
    db: &std::sync::Arc<std::sync::Mutex<crate::db::Database>>,
    app: Option<&tauri::AppHandle>,
) -> Result<RefreshIconsReport, String> {
    use tauri::Emitter;

    let (shortcuts, bases, cache, cache_error) = {
        let db = db.lock().map_err(|e| e.to_string())?;
        let shortcuts = db.get_all_shortcuts().map_err(|e| e.to_string())?;
        let bases = crate::paths::candidate_bases(&db);
        // 音速启动的图标缓存：目标已被移动/删除时用它兜底。
        // 只在这里读一次，避免在本就慢的循环里反复开文件。
        let hint = db.get_config("vstartInstallDir").ok().flatten();
        let (cache, err) =
            crate::commands::vicon::VIconCache::discover_with_reason(hint.as_deref());
        (shortcuts, bases, cache, err)
    };

    let mut updates: Vec<(String, String)> = Vec::new();
    let mut failed = 0usize;
    let mut skipped = 0usize;
    let mut from_cache = 0usize;
    let total = shortcuts.len();
    // 每 8 个报一次进度，避免事件把 IPC 刷满
    let step = 8usize;

    for (index, shortcut) in shortcuts.iter().enumerate() {
        let Some(target) = refresh_target(&shortcut.shortcut_type, &shortcut.target, &bases) else {
            skipped += 1;
            continue;
        };
        match extract_icon(&target) {
            Ok(data_url) if data_url.starts_with("data:image/") => {
                updates.push((shortcut.id.clone(), data_url));
            }
            _ => {
                // 实时提取失败（目标不在了）→ 退到音速启动的图标缓存
                match cache.as_ref().and_then(|c| c.icon_for(&shortcut.name)) {
                    Some(data_url) => {
                        updates.push((shortcut.id.clone(), data_url));
                        from_cache += 1;
                    }
                    None => failed += 1,
                }
            }
        }

        if let Some(app) = app {
            if index % step == 0 || index + 1 == total {
                let _ = app.emit(
                    "refresh-icons-progress",
                    serde_json::json!({ "done": index + 1, "total": total }),
                );
            }
        }
    }

    let updated = updates.len();
    {
        let db = db.lock().map_err(|e| e.to_string())?;
        for (id, data_url) in &updates {
            db.update_icon_cache(id, Some(data_url))
                .map_err(|e| format!("写入图标缓存失败：{e}"))?;
        }
    }

    // 提取失败的那些条目，本来还能从音速启动的缓存里补；缓存自己也读不到时，
    // 必须把原因说出来，否则用户只看到一个「N 个未提取到」，不知道该干什么。
    let cache_note = if failed > 0 {
        match (cache.as_ref(), cache_error) {
            (None, Some(err)) => Some(match err {
                crate::commands::vicon::LoadError::Locked => format!(
                    "{}；退出音速启动后再点一次「缓存图标」，失效路径的图标就能补上",
                    err.message()
                ),
                _ => format!(
                    "{}，所以 {} 个失效路径的图标补不回来",
                    err.message(),
                    failed
                ),
            }),
            (None, None) => Some(format!(
                "{failed} 个目标已失效，也没找到音速启动的图标缓存可补"
            )),
            // 缓存可用却仍有失败，说明那些名字在缓存里也没有，无需额外解释
            (Some(_), _) => None,
        }
    } else {
        None
    };

    Ok(RefreshIconsReport {
        total,
        updated,
        failed,
        skipped,
        from_cache,
        cache_note,
    })
}

/// 统计 EXE/DLL/ICO 里可用的图标数量
#[tauri::command]
pub fn count_file_icons(path: String) -> Result<u32, String> {
    #[cfg(target_os = "windows")]
    {
        if path.trim().is_empty() {
            return Err("Empty path".to_string());
        }
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::UI::Shell::ExtractIconExW;

        let wide: Vec<u16> = OsStr::new(&path)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let count = unsafe {
            ExtractIconExW(
                wide.as_ptr(),
                -1,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                0,
            )
        };
        if count == 0 {
            return Err(format!("该文件没有内嵌图标: {path}"));
        }
        Ok(count)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Err("Icon extraction is only supported on Windows".to_string())
    }
}

/// 按序号提取图标（0 起）
#[tauri::command]
pub fn extract_file_icon(path: String, index: u32) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::UI::Shell::ExtractIconExW;
        use windows_sys::Win32::UI::WindowsAndMessaging::{DestroyIcon, HICON};

        let wide: Vec<u16> = OsStr::new(&path)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let mut large: HICON = std::ptr::null_mut();
        let count = unsafe {
            ExtractIconExW(
                wide.as_ptr(),
                index as i32,
                &mut large,
                std::ptr::null_mut(),
                1,
            )
        };
        if count == 0 || large.is_null() {
            return Err(format!("图标序号越界: {index}"));
        }
        let result = unsafe { hicon_to_png(large) };
        unsafe { DestroyIcon(large) };
        result
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (path, index);
        Err("Icon extraction is only supported on Windows".to_string())
    }
}

#[cfg(target_os = "windows")]
fn sh_get_icon(path: &str) -> Result<windows_sys::Win32::UI::WindowsAndMessaging::HICON, String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON};

    let wide: Vec<u16> = OsStr::new(path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut file_info: SHFILEINFOW = unsafe { std::mem::zeroed() };
    let ok = unsafe {
        SHGetFileInfoW(
            wide.as_ptr(),
            0,
            &mut file_info,
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON,
        )
    };
    if ok == 0 || file_info.hIcon.is_null() {
        return Err(format!("No icon available for: {path}"));
    }
    Ok(file_info.hIcon)
}

#[cfg(target_os = "windows")]
#[allow(unsafe_op_in_unsafe_fn)]
unsafe fn hicon_to_png(
    hicon: windows_sys::Win32::UI::WindowsAndMessaging::HICON,
) -> Result<String, String> {
    let (rgba, width, height) = hicon_to_rgba(hicon)?;
    encode_png_data_url(rgba, width, height)
}

#[cfg(target_os = "windows")]
#[allow(unsafe_op_in_unsafe_fn)]
unsafe fn hicon_to_rgba(
    hicon: windows_sys::Win32::UI::WindowsAndMessaging::HICON,
) -> Result<(Vec<u8>, u32, u32), String> {
    use std::ffi::c_void;
    use windows_sys::Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetIconInfo, ICONINFO};

    fn make_bmi(bits_per_px: u16, width: i32, height: i32) -> BITMAPINFO {
        BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                // 正数 = 自底向上，GetDIBits 的标准用法；之后统一翻转。
                biHeight: height,
                biPlanes: 1,
                biBitCount: bits_per_px,
                biCompression: BI_RGB,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: unsafe { std::mem::zeroed() },
        }
    }

    let mut icon_info: ICONINFO = std::mem::zeroed();
    if GetIconInfo(hicon, &mut icon_info) == 0 || icon_info.hbmColor.is_null() {
        return Err("No color bitmap for icon".to_string());
    }

    // 位图真实尺寸：高 DPI 下可能是 40x40、48x48
    let mut bmp: BITMAP = std::mem::zeroed();
    let got = GetObjectW(
        icon_info.hbmColor,
        std::mem::size_of::<BITMAP>() as i32,
        &mut bmp as *mut _ as *mut c_void,
    );
    let width = if got != 0 && bmp.bmWidth > 0 {
        bmp.bmWidth
    } else {
        FALLBACK_SIZE
    };
    let height = if got != 0 && bmp.bmHeight.abs() > 0 {
        bmp.bmHeight.abs()
    } else {
        FALLBACK_SIZE
    };

    let screen_dc = GetDC(std::ptr::null_mut());
    if screen_dc.is_null() {
        DeleteObject(icon_info.hbmColor);
        if !icon_info.hbmMask.is_null() {
            DeleteObject(icon_info.hbmMask);
        }
        return Err("Failed to get screen DC".to_string());
    }

    let px_count = (width * height) as usize;
    let mut color_bmi = make_bmi(32, width, height);
    let mut bgra = vec![0u8; px_count * 4];
    let color_lines = GetDIBits(
        screen_dc,
        icon_info.hbmColor,
        0,
        height as u32,
        bgra.as_mut_ptr() as *mut _,
        &mut color_bmi,
        DIB_RGB_COLORS,
    );

    // 没有 alpha 通道时，用掩码位图补 alpha（bit=1 表示透明）
    let has_alpha = bgra.chunks_exact(4).any(|px| px[3] != 0);
    let mask_stride = ((width + 31) / 32 * 4) as usize;
    let mut mask_bits = vec![0u8; mask_stride * height as usize];
    let mask_lines = if !has_alpha && !icon_info.hbmMask.is_null() {
        let mut mask_bmi = make_bmi(1, width, height);
        GetDIBits(
            screen_dc,
            icon_info.hbmMask,
            0,
            height as u32,
            mask_bits.as_mut_ptr() as *mut _,
            &mut mask_bmi,
            DIB_RGB_COLORS,
        )
    } else {
        0
    };

    // 像素已复制到 Vec，现在可以安全释放 GDI 资源。
    ReleaseDC(std::ptr::null_mut(), screen_dc);
    DeleteObject(icon_info.hbmColor);
    if !icon_info.hbmMask.is_null() {
        DeleteObject(icon_info.hbmMask);
    }

    if color_lines == 0 {
        return Err("Failed to read icon pixels".to_string());
    }

    let w = width as usize;
    let h = height as usize;
    let mut rgba = vec![0u8; px_count * 4];
    for y in 0..h {
        let src_row = h - 1 - y; // 翻转成 top-down
        for x in 0..w {
            let s = (src_row * w + x) * 4;
            let d = (y * w + x) * 4;
            // BGRA -> RGBA
            rgba[d] = bgra[s + 2];
            rgba[d + 1] = bgra[s + 1];
            rgba[d + 2] = bgra[s];
            rgba[d + 3] = if has_alpha {
                bgra[s + 3]
            } else if mask_lines != 0 {
                let byte = mask_bits[src_row * mask_stride + x / 8];
                if (byte >> (7 - (x % 8))) & 1 == 1 {
                    0
                } else {
                    255
                }
            } else {
                255
            };
        }
    }
    Ok((rgba, width as u32, height as u32))
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    fn notepad() -> String {
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
        format!("{root}\\System32\\notepad.exe")
    }

    /// 手动运行：cargo test extract_notepad_icon -- --ignored --nocapture
    #[test]
    #[ignore]
    fn extract_notepad_icon() {
        let exe = notepad();
        let url = super::extract_icon(&exe).expect("should extract notepad icon");
        assert!(url.starts_with("data:image/png;base64,"));
        // 32x32 的 PNG 编码后必然大于 200 字节
        assert!(url.len() > 200, "unexpectedly small icon: {}", url.len());
    }

    #[test]
    fn extract_icon_rejects_empty_path() {
        assert!(super::extract_icon("   ").is_err());
    }

    /// 只写程序名的系统项（VStart 老数据里的 `calc.exe`、`cmd.exe`、`msconfig`）
    /// 必须能取到图标——它们靠 System32 / PATH 启动，按路径找不到文件。
    #[test]
    fn extract_icon_resolves_bare_command_name() {
        for name in ["notepad.exe", "msconfig"] {
            let url =
                super::extract_icon(name).unwrap_or_else(|e| panic!("{name} 应能取到图标：{e}"));
            assert!(url.starts_with("data:image/png;base64,"), "{name}: {url}");
            assert!(url.len() > 200, "{name} 图标过小：{}", url.len());
        }
        // 真找不到的命令名照旧报错，不能返回空图
        assert!(super::extract_icon("no_such_tool_zz.exe").is_err());
    }

    /// 手动排查用：逐个裸命令名试提取图标，打印成功与否和 PNG 体积。
    /// `PROBE_COMMANDS="calc.exe,devmgmt.msc" cargo test probe_bare_icons -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn probe_bare_icons() {
        let list = std::env::var("PROBE_COMMANDS").unwrap_or_else(|_| {
            "calc.exe,notepad.exe,cmd.exe,mspaint.exe,taskmgr.exe,regedit.exe,control.exe,\
             mstsc.exe,msinfo32.exe,rundll32.exe,explorer.exe,devmgmt.msc,diskmgmt.msc,msconfig"
                .to_string()
        });
        for name in list.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()) {
            match super::extract_icon(name) {
                Ok(url) => println!("OK    {name}  png≈{}B", url.len()),
                Err(e) => println!("FAIL  {name}  {e}"),
            }
        }
    }

    /// 手动运行：cargo test --lib probe_real_exe -- --ignored --nocapture
    /// 用真实的三方 exe 对比「Shell 路径」与「资源直读路径」的结果差异。
    #[test]
    #[ignore]
    fn probe_real_exe() {
        let path = std::env::var("PROBE_EXE").unwrap_or_else(|_| {
            r"D:\Program Files\JetBrains\ideaIU-2023.3.6.win\bin\idea64.exe".to_string()
        });
        println!("== {path}");

        match super::sh_get_icon(&path) {
            Ok(h) => {
                let rgba = unsafe { super::hicon_to_rgba(h) };
                match rgba {
                    Ok((px, w, hh)) => {
                        let opaque = px.chunks_exact(4).filter(|p| p[3] > 8).count();
                        let total = (w * hh) as usize;
                        println!(
                            "SHGetFileInfo: {}x{} 不透明像素 {}/{} ({:.1}%)",
                            w,
                            hh,
                            opaque,
                            total,
                            opaque as f64 * 100.0 / total as f64
                        );
                    }
                    Err(e) => println!("SHGetFileInfo hicon_to_rgba 失败: {e}"),
                }
                unsafe {
                    windows_sys::Win32::UI::WindowsAndMessaging::DestroyIcon(h);
                }
            }
            Err(e) => println!("SHGetFileInfo 失败: {e}"),
        }

        match super::count_file_icons(path.clone()) {
            Ok(n) => {
                println!("ExtractIconEx 计数: {n}");
                for i in 0..n.min(8) {
                    match super::extract_file_icon(path.clone(), i) {
                        Ok(url) => println!("  ExtractIconEx #{i}: OK base64 长度 {}", url.len()),
                        Err(e) => println!("  ExtractIconEx #{i}: 失败 {e}"),
                    }
                }
            }
            Err(e) => println!("ExtractIconEx 计数失败: {e}"),
        }
    }

    #[test]
    fn refresh_target_skips_url_and_resolves_relative() {
        let bases = vec!["D:\\VStart".to_string()];
        assert_eq!(
            super::refresh_target("application", "D:\\Tools\\a.exe", &bases).as_deref(),
            Some("D:\\Tools\\a.exe")
        );
        assert_eq!(
            super::refresh_target("application", "./soft/a.exe", &bases).as_deref(),
            Some("D:\\VStart\\soft\\a.exe")
        );
        assert!(super::refresh_target("url", "https://example.com", &bases).is_none());
        assert!(super::refresh_target("application", "#ShutDown", &bases).is_none());
        assert!(super::refresh_target("unsupported", "x", &bases).is_none());
    }

    #[test]
    fn counts_and_extracts_indexed_icons() {
        let exe = notepad();
        let count = super::count_file_icons(exe.clone()).expect("count icons");
        assert!(count >= 1, "notepad should embed icons");

        let first = super::extract_file_icon(exe.clone(), 0).expect("extract icon 0");
        assert!(first.starts_with("data:image/png;base64,"));

        // 越界序号必须报错，而不是 panic 或返回空图
        assert!(super::extract_file_icon(exe, count + 5).is_err());
    }
}
