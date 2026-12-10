//! 本机机密的最小封装：用 Windows DPAPI 加密后再落库。
//!
//! 「网址快速登录」要把密码保存下来，明文存进 SQLite 不合适 —— 数据库是绿色版
//! 放在程序目录的，复制走就等于泄露。DPAPI 用当前用户账户的密钥加密，
//! 换一台机器/换一个用户都解不开，正好符合这个场景。

#[cfg(target_os = "windows")]
pub fn protect(plain: &str) -> Result<String, String> {
    use base64::Engine;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPT_INTEGER_BLOB,
    };

    let mut data = plain.as_bytes().to_vec();
    let mut input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_mut_ptr(),
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };

    let ok = unsafe {
        CryptProtectData(
            &mut input,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            0,
            &mut output,
        )
    };
    if ok == 0 {
        return Err("加密失败（DPAPI）".to_string());
    }
    let bytes = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
    unsafe { windows_sys::Win32::Foundation::LocalFree(output.pbData as *mut core::ffi::c_void) };

    Ok(format!(
        "dpapi:{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

#[cfg(target_os = "windows")]
pub fn unprotect(stored: &str) -> Result<String, String> {
    use base64::Engine;
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPT_INTEGER_BLOB,
    };

    let Some(encoded) = stored.strip_prefix("dpapi:") else {
        // 兼容手工写入的明文（老数据/用户手动改）
        return Ok(stored.to_string());
    };
    let mut data = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| "密码数据损坏（base64）".to_string())?;

    let mut input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_mut_ptr(),
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };

    let ok = unsafe {
        CryptUnprotectData(
            &mut input,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            0,
            &mut output,
        )
    };
    if ok == 0 {
        return Err("密码解密失败（可能不是本机保存的密码）".to_string());
    }
    let bytes = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
    unsafe { windows_sys::Win32::Foundation::LocalFree(output.pbData as *mut core::ffi::c_void) };

    String::from_utf8(bytes).map_err(|_| "密码内容不是合法文本".to_string())
}

#[cfg(not(target_os = "windows"))]
pub fn protect(_plain: &str) -> Result<String, String> {
    Err("仅 Windows 支持保存登录密码".to_string())
}

#[cfg(not(target_os = "windows"))]
pub fn unprotect(_stored: &str) -> Result<String, String> {
    Err("仅 Windows 支持保存登录密码".to_string())
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::*;

    #[test]
    fn round_trips_through_dpapi() {
        let secret = "P@ssw0rd-中文-🙂";
        let stored = protect(secret).expect("加密应成功");
        assert!(stored.starts_with("dpapi:"));
        // 密文里不应出现明文片段
        assert!(!stored.contains("P@ssw0rd"));
        assert_eq!(unprotect(&stored).unwrap(), secret);
    }

    #[test]
    fn keeps_legacy_plaintext_readable() {
        assert_eq!(unprotect("plain-password").unwrap(), "plain-password");
    }

    #[test]
    fn rejects_corrupted_ciphertext() {
        assert!(unprotect("dpapi:bm90LXZhbGlk").is_err());
    }
}
