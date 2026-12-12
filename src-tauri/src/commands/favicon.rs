//! 网站图标抓取：WinHTTP 直连，无需引入额外 HTTP 依赖。
//!
//! 顺序：`/favicon.ico` → 首页 HTML 里的 `<link rel="icon">`。
//! 返回 data URL，和 exe 图标一样直接存进 shortcuts.icon_cache。

use serde::Serialize;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FaviconResult {
    pub data_url: String,
    /// 实际抓取的地址，便于排查
    pub source: String,
}

use crate::commands::http::{get as http_get, origin, parse_url, UrlParts};

/// 把相对地址解析成绝对地址（只处理 icon 链接常见的三种形式）
fn resolve_href(href: &str, base: &UrlParts) -> String {
    let href = href.trim().trim_matches('"').trim_matches('\'');
    if href.starts_with("http://") || href.starts_with("https://") {
        return href.to_string();
    }
    if let Some(rest) = href.strip_prefix("//") {
        let scheme = if base.secure { "https" } else { "http" };
        return format!("{scheme}://{rest}");
    }
    if href.starts_with('/') {
        return format!("{}{}", origin(base), href);
    }
    format!("{}/{}", origin(base), href.trim_start_matches("./"))
}

fn attr_value(tag: &str, name: &str) -> Option<String> {
    let needle = format!("{name}=");
    let start = tag.find(&needle)? + needle.len();
    let rest = &tag[start..];
    let quote = rest.chars().next()?;
    if quote == '"' || quote == '\'' {
        let body = &rest[quote.len_utf8()..];
        let end = body.find(quote)?;
        Some(body[..end].to_string())
    } else {
        let end = rest
            .find(|c: char| c.is_whitespace() || c == '>')
            .unwrap_or(rest.len());
        Some(rest[..end].to_string())
    }
}

/// 从首页 HTML 里找 `<link rel="...icon..." href="...">`
fn find_icon_href(html: &str, base: &UrlParts) -> Option<String> {
    let lower = html.to_lowercase();
    let mut cursor = 0usize;
    while let Some(rel) = lower[cursor..].find("<link") {
        let start = cursor + rel;
        let end = match lower[start..].find('>') {
            Some(e) => start + e,
            None => lower.len(),
        };
        let tag = &lower[start..end];
        if tag.contains("icon") {
            if let Some(href) = attr_value(tag, "href") {
                return Some(resolve_href(&href, base));
            }
        }
        cursor = end.max(start + 1);
    }
    None
}

/// 校验字节是否是可用的图片，并按魔数返回 MIME
fn sniff_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x00, 0x00, 0x01, 0x00]) {
        return Some("image/x-icon");
    }
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Some("image/png");
    }
    if bytes.starts_with(b"GIF8") {
        return Some("image/gif");
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    // SVG 是文本，检查前若干个非空字节
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(200)]).to_lowercase();
    if head.contains("<svg") {
        return Some("image/svg+xml");
    }
    None
}

const MAX_BYTES: usize = 256 * 1024;

fn to_data_url(bytes: &[u8], mime: &str) -> String {
    use base64::Engine;
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!("data:{mime};base64,{encoded}")
}

#[cfg(target_os = "windows")]
fn fetch(url: &str) -> Result<FaviconResult, String> {
    let parts = parse_url(url)?;
    let origin_str = origin(&parts);

    // 1) 标准位置
    let ico_url = format!("{origin_str}/favicon.ico");
    if let Ok((status, body)) = http_get(
        &parts.host,
        parts.port,
        "/favicon.ico",
        parts.secure,
        MAX_BYTES,
    ) {
        if (200..300).contains(&status) {
            if let Some(mime) = sniff_image_mime(&body) {
                return Ok(FaviconResult {
                    data_url: to_data_url(&body, mime),
                    source: ico_url,
                });
            }
        }
    }

    // 2) 解析首页里的 icon 链接
    let (status, html) = http_get(
        &parts.host,
        parts.port,
        &parts.path,
        parts.secure,
        MAX_BYTES,
    )
    .map_err(|e| format!("访问首页失败: {e}"))?;
    if !(200..300).contains(&status) {
        return Err(format!("首页返回 {status}"));
    }
    let html = String::from_utf8_lossy(&html).to_string();
    let href = find_icon_href(&html, &parts).ok_or_else(|| "页面未声明图标".to_string())?;

    let icon_parts = parse_url(&href)?;
    let path = icon_parts.path.clone();
    let (status, body) = http_get(
        &icon_parts.host,
        icon_parts.port,
        &path,
        icon_parts.secure,
        MAX_BYTES,
    )?;
    if !(200..300).contains(&status) {
        return Err(format!("图标返回 {status}"));
    }
    let mime = sniff_image_mime(&body).ok_or_else(|| "返回内容不是图片".to_string())?;
    Ok(FaviconResult {
        data_url: to_data_url(&body, mime),
        source: href,
    })
}

#[cfg(not(target_os = "windows"))]
fn fetch(_url: &str) -> Result<FaviconResult, String> {
    Err("仅 Windows 支持抓取网站图标".to_string())
}

/// 抓取网站图标。要访问外网，慢站点可能等数秒，放后台线程避免卡住界面。
#[tauri::command]
pub async fn fetch_favicon(url: String) -> Result<FaviconResult, String> {
    crate::commands::offload(move || {
        let result = fetch(&url)?;
        // 过大的图标（如 512px PNG）直接放弃，避免数据库膨胀
        if result.data_url.len() > 400 * 1024 {
            return Err("图标文件过大".to_string());
        }
        Ok(result)
    })
    .await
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
    fn resolves_relative_icon_hrefs() {
        let base = parse_url("https://a.com/x/y").unwrap();
        assert_eq!(
            resolve_href("//cdn.com/i.png", &base),
            "https://cdn.com/i.png"
        );
        assert_eq!(resolve_href("/i.png", &base), "https://a.com/i.png");
        assert_eq!(resolve_href("i.png", &base), "https://a.com/i.png");
        assert_eq!(
            resolve_href("http://b.com/i.ico", &base),
            "http://b.com/i.ico"
        );
    }

    #[test]
    fn finds_icon_link_in_html() {
        let base = parse_url("https://a.com").unwrap();
        let html = r#"<html><head><link rel="shortcut icon" href="/static/fav.ico"><title>x</title></head></html>"#;
        assert_eq!(
            find_icon_href(html, &base).unwrap(),
            "https://a.com/static/fav.ico"
        );
    }

    #[test]
    fn ignores_non_icon_links() {
        let base = parse_url("https://a.com").unwrap();
        let html = r#"<link rel="stylesheet" href="/a.css"><link rel="icon" href="/b.png">"#;
        assert_eq!(find_icon_href(html, &base).unwrap(), "https://a.com/b.png");
    }

    /// 手动运行：cargo test fetch_real_favicon -- --ignored --nocapture
    #[test]
    #[ignore]
    fn fetch_real_favicon() {
        match fetch("https://www.baidu.com") {
            Ok(r) => eprintln!("OK source={} len={}", r.source, r.data_url.len()),
            Err(e) => eprintln!("FAIL {e}"),
        }
    }

    #[test]
    fn sniffs_common_image_formats() {
        assert_eq!(sniff_image_mime(&[0, 0, 1, 0, 9]), Some("image/x-icon"));
        assert_eq!(
            sniff_image_mime(&[0x89, b'P', b'N', b'G']),
            Some("image/png")
        );
        assert_eq!(
            sniff_image_mime(b"<svg xmlns=\"...\"></svg>"),
            Some("image/svg+xml")
        );
        assert_eq!(sniff_image_mime(b"<html>not found</html>"), None);
    }
}
