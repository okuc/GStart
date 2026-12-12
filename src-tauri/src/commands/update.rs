//! 版本更新检查。
//!
//! 默认直接读发布平台的最新 Release：先 GitHub，失败再回退 Gitee。
//! 新版本同时发在 GitHub 与 Gitee，任一站点可达即可拿到版本号，不依赖自建服务端。
//!
//! 另外仍支持用户自定义 manifest 地址（设置里的「更新地址」），格式：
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

/// 发布平台。顺序即查询顺序：国内网络访问 GitHub 常常超时，所以 Gitee 作为
/// 第一回退；两个都拿不到才算失败。
/// 第三项是该站点「某个标签的发布页」前缀 —— Gitee 的 Release JSON 里没有
/// `html_url`，只能自己拼。
const RELEASE_SOURCES: [(&str, &str, &str); 2] = [
    (
        "GitHub",
        "https://api.github.com/repos/okuc/GStart/releases/latest",
        "https://github.com/okuc/GStart/releases/tag/",
    ),
    (
        "Gitee",
        "https://gitee.com/api/v5/repos/okuc/GStart/releases/latest",
        "https://gitee.com/okuc/GStart/releases/tag/",
    ),
];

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
    /// 数据来源（"GitHub" / "Gitee" / "自定义"），仅用于界面提示
    #[serde(default, skip_deserializing)]
    pub source: Option<String>,
}

impl UpdateManifest {
    fn new(version: String) -> Self {
        Self {
            version,
            notes: None,
            url: None,
            mandatory: false,
            source: None,
        }
    }
}

/// GitHub / Gitee 的 Release JSON 共有的字段。
/// 两个平台的 assets 结构一致（`name` + `browser_download_url`），可以共用一套解析。
#[derive(Debug, Clone, Deserialize)]
struct ReleasePayload {
    #[serde(default)]
    tag_name: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    assets: Vec<ReleaseAsset>,
}

#[derive(Debug, Clone, Deserialize)]
struct ReleaseAsset {
    #[serde(default)]
    name: String,
    #[serde(default)]
    browser_download_url: String,
}

/// 下载链接只认自己的产物：`-setup.exe` > 其它 `.exe` > 带 portable 的 zip。
/// Gitee 的 Release 附件里常混着平台自动生成的源码包（`xxx.zip` / `xxx.tar.gz`），
/// 点进去会让用户下一份源码，所以宁可退回发布页。
fn pick_download_url(payload: &ReleasePayload) -> Option<String> {
    let rank = |name: &str| -> Option<u8> {
        let lower = name.to_ascii_lowercase();
        if lower.ends_with("-setup.exe") || (lower.contains("setup") && lower.ends_with(".exe")) {
            Some(0)
        } else if lower.ends_with(".exe") {
            Some(1)
        } else if lower.contains("portable") && lower.ends_with(".zip") {
            Some(2)
        } else {
            None
        }
    };
    let mut assets: Vec<&ReleaseAsset> = payload
        .assets
        .iter()
        .filter(|a| !a.browser_download_url.is_empty() && rank(&a.name).is_some())
        .collect();
    assets.sort_by_key(|a| rank(&a.name).unwrap_or(3));
    assets
        .first()
        .map(|a| a.browser_download_url.clone())
        .or_else(|| payload.html_url.clone())
}

/// 把 Release JSON 归一化成 manifest。tag 形如 `v1.4.20`，版本号比较里会去掉 v。
/// `page_base` 用于 Gitee 这类没有 `html_url` 的平台：拿不到附件时拼发布页链接。
fn release_to_manifest(
    payload: ReleasePayload,
    source: &str,
    page_base: &str,
) -> Result<UpdateManifest, String> {
    let version = payload.tag_name.trim().to_string();
    if version.is_empty() {
        return Err("Release 缺少 tag_name".to_string());
    }
    let mut manifest = UpdateManifest::new(version.clone());
    // Release 说明优先用正文，正文为空时退回标题
    manifest.notes = payload
        .body
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| payload.name.clone());
    manifest.url = pick_download_url(&payload).or_else(|| {
        if page_base.is_empty() {
            None
        } else {
            Some(format!("{page_base}{version}"))
        }
    });
    manifest.source = Some(source.to_string());
    Ok(manifest)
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
    /// 这条信息来自哪个站点（GitHub / Gitee / 自定义）
    pub source: Option<String>,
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
    let custom = manifest_url
        .map(|u| u.trim().to_string())
        .filter(|u| !u.is_empty());

    let manifest = match custom {
        // 用户自己填了地址就只认它，行为可预期
        Some(url) => {
            let mut m = fetch_manifest(&url)?;
            m.source = Some("自定义".to_string());
            m
        }
        None => fetch_latest_release()?,
    };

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
        source: manifest.source,
    })
}

/// 按 GitHub → Gitee 的顺序取最新 Release，第一个成功的就用。
/// 两个都失败时把两边的错误都带出来，方便用户判断是网络还是仓库还没发版。
fn fetch_latest_release() -> Result<UpdateManifest, String> {
    let mut errors: Vec<String> = Vec::new();
    for (label, url, page_base) in RELEASE_SOURCES {
        match crate::commands::http::download(url, MAX_MANIFEST_BYTES)
            .map_err(|e| e.to_string())
            .and_then(|bytes| {
                String::from_utf8(bytes)
                    .map_err(|_| "返回内容不是合法文本".to_string())
                    .and_then(|text| {
                        serde_json::from_str::<ReleasePayload>(&text)
                            .map_err(|e| format!("返回内容不是 Release JSON：{e}"))
                    })
            })
            .and_then(|payload| release_to_manifest(payload, label, page_base))
        {
            Ok(manifest) => return Ok(manifest),
            Err(e) => errors.push(format!("{label}: {e}")),
        }
    }
    Err(format!(
        "检查更新失败（{}）。若仓库尚未发布 Release，属正常情况。",
        errors.join("；")
    ))
}

/// 读用户自定义的静态 manifest
fn fetch_manifest(url: &str) -> Result<UpdateManifest, String> {
    let bytes = crate::commands::http::download(url, MAX_MANIFEST_BYTES)
        .map_err(|e| format!("获取更新信息失败: {e}"))?;
    let text = String::from_utf8(bytes).map_err(|_| "更新信息不是合法文本".to_string())?;
    serde_json::from_str(&text).map_err(|e| format!("更新信息格式错误: {e}"))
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
        assert_eq!(m.source, None);
    }

    #[test]
    fn parses_github_release_payload() {
        // 注意：正文里别放 "# 序列，否则会提前终止原始字符串
        let json = r#"{
            "tag_name": "v1.5.0",
            "name": "v1.5.0",
            "body": "更新内容\n- 修复若干问题",
            "html_url": "https://github.com/okuc/GStart/releases/tag/v1.5.0",
            "assets": [
                {"name": "GStart-1.5.0-x64-portable.zip", "browser_download_url": "https://x/portable.zip"},
                {"name": "GStart_1.5.0_x64-setup.exe", "browser_download_url": "https://x/setup.exe"}
            ]
        }"#;
        let payload: ReleasePayload = serde_json::from_str(json).unwrap();
        let m = release_to_manifest(
            payload,
            "GitHub",
            "https://github.com/okuc/GStart/releases/tag/",
        )
        .unwrap();
        assert_eq!(m.version, "v1.5.0");
        assert_eq!(m.source.as_deref(), Some("GitHub"));
        assert!(m.notes.unwrap().contains("修复"));
        // 安装包优先于便携包
        assert_eq!(m.url.as_deref(), Some("https://x/setup.exe"));
    }

    #[test]
    fn parses_gitee_release_payload() {
        // Gitee 的 JSON 没有 html_url，附件也没有时要自己拼发布页
        let json = r#"{
            "tag_name": "v1.4.21",
            "name": "v1.4.21",
            "body": "",
            "assets": []
        }"#;
        let payload: ReleasePayload = serde_json::from_str(json).unwrap();
        let m = release_to_manifest(
            payload,
            "Gitee",
            "https://gitee.com/okuc/GStart/releases/tag/",
        )
        .unwrap();
        assert_eq!(m.version, "v1.4.21");
        assert_eq!(m.source.as_deref(), Some("Gitee"));
        // 正文为空时退回标题
        assert_eq!(m.notes.as_deref(), Some("v1.4.21"));
        assert_eq!(
            m.url.as_deref(),
            Some("https://gitee.com/okuc/GStart/releases/tag/v1.4.21")
        );
    }

    #[test]
    fn gitee_source_archive_is_not_treated_as_installer() {
        // Gitee 常见的是自动生成的源码包，点进去只会下一份源码
        let json = r#"{
            "tag_name": "v1.4.21",
            "assets": [
                {"name": "v1.4.21.zip", "browser_download_url": "https://gitee.com/x/archive/v1.4.21.zip"},
                {"name": "v1.4.21.tar.gz", "browser_download_url": "https://gitee.com/x/archive/v1.4.21.tar.gz"}
            ]
        }"#;
        let payload: ReleasePayload = serde_json::from_str(json).unwrap();
        let m = release_to_manifest(
            payload,
            "Gitee",
            "https://gitee.com/okuc/GStart/releases/tag/",
        )
        .unwrap();
        assert_eq!(
            m.url.as_deref(),
            Some("https://gitee.com/okuc/GStart/releases/tag/v1.4.21"),
            "源码包不能当成下载地址"
        );
    }

    #[test]
    fn release_without_tag_is_rejected() {
        let json = r#"{"name":"无 tag","assets":[]}"#;
        let payload: ReleasePayload = serde_json::from_str(json).unwrap();
        assert!(release_to_manifest(payload, "GitHub", "").is_err());
    }

    #[test]
    fn release_payload_error_object_is_not_a_release() {
        // GitHub 触发限流时返回的是 {"message": "..."}，不能当成新版本
        let json = r#"{"message":"API rate limit exceeded"}"#;
        let payload: ReleasePayload = serde_json::from_str(json).unwrap();
        assert!(release_to_manifest(payload, "GitHub", "").is_err());
    }
}
