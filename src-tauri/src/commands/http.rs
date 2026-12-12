//! 极简 HTTP GET：WinHTTP 直连，不引入额外依赖。
//!
//! 只服务两个场景：抓网站图标、下载皮肤包。都不需要 POST / 认证 / 流式。

pub struct UrlParts {
    pub secure: bool,
    pub host: String,
    pub port: u16,
    pub path: String,
}

/// 解析网址。缺少协议时按 https 处理。
pub fn parse_url(raw: &str) -> Result<UrlParts, String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Err("网址为空".to_string());
    }
    let (secure, rest) = if let Some(r) = raw.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = raw.strip_prefix("http://") {
        (false, r)
    } else {
        (true, raw)
    };
    let rest = rest.trim_start_matches('/');
    let (host_port, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, "/"),
    };
    if host_port.is_empty() {
        return Err("无法解析域名".to_string());
    }
    let (host, port) = match host_port.rsplit_once(':') {
        Some((h, p)) if !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()) => (
            h.to_string(),
            p.parse::<u16>().unwrap_or(if secure { 443 } else { 80 }),
        ),
        _ => (host_port.to_string(), if secure { 443 } else { 80 }),
    };
    Ok(UrlParts {
        secure,
        host,
        port,
        path: if path.is_empty() {
            "/".to_string()
        } else {
            path.to_string()
        },
    })
}

pub fn origin(parts: &UrlParts) -> String {
    let scheme = if parts.secure { "https" } else { "http" };
    let default_port = if parts.secure { 443 } else { 80 };
    if parts.port == default_port {
        format!("{scheme}://{}", parts.host)
    } else {
        format!("{scheme}://{}", scheme_port(parts))
    }
}

fn scheme_port(parts: &UrlParts) -> String {
    format!("{}:{}", parts.host, parts.port)
}

#[cfg(target_os = "windows")]
pub fn get(
    host: &str,
    port: u16,
    path: &str,
    secure: bool,
    max_bytes: usize,
) -> Result<(u32, Vec<u8>), String> {
    winhttp::get(host, port, path, secure, max_bytes)
}

#[cfg(not(target_os = "windows"))]
pub fn get(
    _host: &str,
    _port: u16,
    _path: &str,
    _secure: bool,
    _max_bytes: usize,
) -> Result<(u32, Vec<u8>), String> {
    Err("仅 Windows 支持直接 HTTP 请求".to_string())
}

/// 下载一个 http(s) 地址的完整内容（自动跟随重定向）
pub fn download(url: &str, max_bytes: usize) -> Result<Vec<u8>, String> {
    let parts = parse_url(url)?;
    let (status, body) = get(
        &parts.host,
        parts.port,
        &parts.path,
        parts.secure,
        max_bytes,
    )?;
    if !(200..300).contains(&status) {
        return Err(format!("服务器返回 {status}"));
    }
    if body.is_empty() {
        return Err("下载内容为空".to_string());
    }
    Ok(body)
}

#[cfg(target_os = "windows")]
mod winhttp {
    use std::ffi::c_void;
    use windows_sys::Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryHeaders,
        WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetOption,
        WinHttpSetTimeouts, WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_FLAG_SECURE,
        WINHTTP_OPTION_REDIRECT_POLICY, WINHTTP_OPTION_REDIRECT_POLICY_ALWAYS,
        WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_STATUS_CODE,
    };

    struct Handle(*mut c_void);

    impl Drop for Handle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { WinHttpCloseHandle(self.0) };
            }
        }
    }

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// 返回 (状态码, 响应体)
    pub fn get(
        host: &str,
        port: u16,
        path: &str,
        secure: bool,
        max_bytes: usize,
    ) -> Result<(u32, Vec<u8>), String> {
        if host.is_empty() || path.is_empty() {
            return Err("无效的请求地址".to_string());
        }
        let agent = wide("GStart/1.2");
        let host_w = wide(host);
        let path_w = wide(path);
        let verb = wide("GET");

        unsafe {
            let session = Handle(WinHttpOpen(
                agent.as_ptr(),
                WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                std::ptr::null(),
                std::ptr::null(),
                0,
            ));
            if session.0.is_null() {
                return Err("WinHttpOpen 失败".to_string());
            }
            // 连接超时/接收超时都压到 4 秒，避免请求把界面卡住
            WinHttpSetTimeouts(session.0, 4000, 4000, 4000, 6000);

            // 默认策略不跟随重定向，很多站点会把 favicon / 皮肤包重定向到 CDN
            let mut policy: u32 = WINHTTP_OPTION_REDIRECT_POLICY_ALWAYS;
            WinHttpSetOption(
                session.0,
                WINHTTP_OPTION_REDIRECT_POLICY,
                &mut policy as *mut _ as *mut c_void,
                4,
            );

            let connect = Handle(WinHttpConnect(session.0, host_w.as_ptr(), port, 0));
            if connect.0.is_null() {
                return Err(format!("无法连接 {host}"));
            }

            let flags = if secure { WINHTTP_FLAG_SECURE } else { 0 };
            let request = Handle(WinHttpOpenRequest(
                connect.0,
                verb.as_ptr(),
                path_w.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                flags,
            ));
            if request.0.is_null() {
                return Err("创建请求失败".to_string());
            }

            if WinHttpSendRequest(request.0, std::ptr::null(), 0, std::ptr::null(), 0, 0, 0) == 0 {
                return Err("发送请求失败".to_string());
            }
            if WinHttpReceiveResponse(request.0, std::ptr::null_mut()) == 0 {
                return Err("接收响应失败".to_string());
            }

            let mut status: u32 = 0;
            let mut len: u32 = 4;
            WinHttpQueryHeaders(
                request.0,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                std::ptr::null(),
                &mut status as *mut _ as *mut c_void,
                &mut len,
                std::ptr::null_mut(),
            );

            let mut body: Vec<u8> = Vec::new();
            let mut buf = vec![0u8; 8192];
            loop {
                let mut read: u32 = 0;
                let ok = WinHttpReadData(
                    request.0,
                    buf.as_mut_ptr() as *mut c_void,
                    buf.len() as u32,
                    &mut read,
                );
                if ok == 0 || read == 0 {
                    break;
                }
                body.extend_from_slice(&buf[..read as usize]);
                if body.len() >= max_bytes {
                    break;
                }
            }
            Ok((status, body))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_urls_with_and_without_scheme() {
        let p = parse_url("www.baidu.com/s?wd=1").unwrap();
        assert!(p.secure);
        assert_eq!(p.host, "www.baidu.com");
        assert_eq!(p.port, 443);
        assert_eq!(p.path, "/s?wd=1");

        let p = parse_url("http://example.com:8080/a/b").unwrap();
        assert!(!p.secure);
        assert_eq!(p.port, 8080);
        assert_eq!(p.path, "/a/b");

        assert!(parse_url("   ").is_err());
    }

    #[test]
    fn builds_origin_with_explicit_port() {
        let p = parse_url("http://a.com:8080/x").unwrap();
        assert_eq!(origin(&p), "http://a.com:8080");
        let p = parse_url("http://a.com/x").unwrap();
        assert_eq!(origin(&p), "http://a.com");
        let p = parse_url("https://a.com/x").unwrap();
        assert_eq!(origin(&p), "https://a.com");
    }
}
