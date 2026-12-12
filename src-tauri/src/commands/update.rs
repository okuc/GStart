//! 版本更新检查：读一个静态 manifest JSON，比对版本号。
//!
//! 没有服务端，manifest 就是一个用户可配置的地址（默认指向项目的
//! `latest.json`），格式：
//! ```json
//! {
//!   "version": "1.3.0",
//!   "notes": "修复若干问题",
//!   "url": "https://example.com/gstart-1.3.0.exe",
//!   "mandatory": false
//! }
//! ```
//! 只判断「有没有新版本」，下载/覆盖安装交给系统和用户 —— 自动替换正在运行的
//! exe 在 Windows 上很容易失败，收益不大。

use serde::{Deserialize, Serialize};

const MAX_MANIFEST_BYTES: usize = 64 * 1024;
const DEFAULT_MANIFEST: &str = "https://raw.githubusercontent.com/gstart/gstart/main/latest.json";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateManifest {
    pub version: String,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub mandatory: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub notes: Option<String>,
    pub url: Option<String>,
    pub mandatory: bool,
}

/// 把 "1.2.10" 拆成 [1,2,10]；非法段按 0 处理，避免一个手写错的 manifest 直接报错。
fn parse_version(text: &str) -> Vec<u32> {
    text.trim()
        .trim_start_matches('v')
        .split('.')
        .map(|part| {
            part.chars()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .parse::<u32>()
                .unwrap_or(0)
        })
        .collect()
}

/// `latest` 是否比 `current` 新（逐段比较，缺失段视为 0）
pub fn is_newer(current: &str, latest: &str) -> bool {
    let cur = parse_version(current);
    let new = parse_version(latest);
    let len = cur.len().max(new.len());
    for i in 0..len {
        let a = *cur.get(i).unwrap_or(&0);
        let b = *new.get(i).unwrap_or(&0);
        if b > a {
            return true;
        }
        if b < a {
            return false;
        }
    }
    false
}

fn current_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// 检查更新。`manifest_url` 为空时用默认地址。
/// 网络请求可能等上十几秒（离线/防火墙），放后台线程，别让窗口在这段时间失去响应。
#[tauri::command]
pub async fn check_update(manifest_url: Option<String>) -> Result<UpdateCheckResult, String> {
    crate::commands::offload(move || check_update_blocking(manifest_url)).await
}

fn check_update_blocking(manifest_url: Option<String>) -> Result<UpdateCheckResult, String> {
    let url = manifest_url
        .map(|u| u.trim().to_string())
        .filter(|u| !u.is_empty())
        .unwrap_or_else(|| DEFAULT_MANIFEST.to_string());

    let bytes = crate::commands::http::download(&url, MAX_MANIFEST_BYTES)
        .map_err(|e| format!("获取更新信息失败: {e}"))?;
    let text = String::from_utf8(bytes).map_err(|_| "更新信息不是合法文本".to_string())?;
    let manifest: UpdateManifest =
        serde_json::from_str(&text).map_err(|e| format!("更新信息格式错误: {e}"))?;

    if manifest.version.trim().is_empty() {
        return Err("更新信息缺少 version 字段".to_string());
    }

    let current = current_version();
    Ok(UpdateCheckResult {
        has_update: is_newer(&current, &manifest.version),
        latest_version: manifest.version.trim().to_string(),
        current_version: current,
        notes: manifest.notes,
        url: manifest.url,
        mandatory: manifest.mandatory,
    })
}

/// 前端「关于」里展示用
#[tauri::command]
pub fn app_version() -> String {
    current_version()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_versions_numerically() {
        assert!(is_newer("1.2.0", "1.3.0"));
        assert!(is_newer("1.2.0", "1.2.1"));
        assert!(is_newer("1.2.9", "1.2.10"), "9 < 10 必须按数值比较");
        assert!(is_newer("1.2", "1.2.1"), "缺失段视为 0");
        assert!(!is_newer("1.2.0", "1.2.0"));
        assert!(!is_newer("1.3.0", "1.2.0"));
        assert!(!is_newer("1.2.0", "1.2.0-beta"));
    }

    #[test]
    fn tolerates_v_prefix_and_garbage() {
        assert!(is_newer("1.0.0", "v1.1.0"));
        assert!(!is_newer("abc", "abd"));
    }

    #[test]
    fn parses_manifest_fields() {
        let m: UpdateManifest = serde_json::from_str(
            r#"{"version":"1.3.0","notes":"x","url":"https://a/b.exe","mandatory":true}"#,
        )
        .unwrap();
        assert_eq!(m.version, "1.3.0");
        assert!(m.mandatory);
        assert_eq!(m.url.as_deref(), Some("https://a/b.exe"));
    }

    #[test]
    fn manifest_without_optional_fields_is_valid() {
        let m: UpdateManifest = serde_json::from_str(r#"{"version":"2.0"}"#).unwrap();
        assert_eq!(m.notes, None);
        assert!(!m.mandatory);
    }
}
