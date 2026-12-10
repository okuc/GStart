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

/// 位图尺寸读取失败时的兜底值
const FALLBACK_SIZE: i32 = 32;

fn encode_png_data_url(rgba: Vec<u8>, width: u32, height: u32) -> Result<String, String> {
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
        let handle = sh_get_icon(path)?;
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
            ExtractIconExW(wide.as_ptr(), index as i32, &mut large, std::ptr::null_mut(), 1)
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
unsafe fn hicon_to_png(hicon: windows_sys::Win32::UI::WindowsAndMessaging::HICON) -> Result<String, String> {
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
        DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BI_RGB, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, DIB_RGB_COLORS,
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
    let width = if got != 0 && bmp.bmWidth > 0 { bmp.bmWidth } else { FALLBACK_SIZE };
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
