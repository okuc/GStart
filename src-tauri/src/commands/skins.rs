//! 皮肤包：导入 / 导出 / 从链接安装。
//!
//! 存储位置：`<exe目录>/data/skins/<id>.json`，一个皮肤一个文件。
//! 包格式（v1）：
//! ```json
//! {
//!   "format": "gstart-skin",
//!   "version": 1,
//!   "id": "ocean-blue",
//!   "name": "海洋蓝",
//!   "author": "someone",
//!   "description": "可选说明",
//!   "colors": { "titlebarStart": "#...", ... }
//! }
//! ```
//! `colors` 必须是完整的 19 个键，缺一个都会拒绝导入 —— 皮肤只换一部分颜色
//! 会出现「白底白字」这类不可用的界面。

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::commands::system::data_dir;

const FORMAT: &str = "gstart-skin";
const VERSION: u32 = 1;
/// 皮肤包只是几十个色值，128KB 足够，避免拿它当文件下载器
const MAX_PACK_BYTES: usize = 128 * 1024;

/// 与前端 `Skin.colors` 一一对应（顺序无关，仅用于完整性校验）
pub const COLOR_KEYS: [&str; 19] = [
    "titlebarStart",
    "titlebarEnd",
    "titlebarText",
    "background",
    "backgroundSecondary",
    "text",
    "textSecondary",
    "border",
    "accent",
    "hover",
    "selected",
    "scrollbar",
    "scrollbarThumb",
    "tabActive",
    "tabInactive",
    "groupHeader",
    "shortcutHover",
    "menuBg",
    "menuHover",
];

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SkinPack {
    #[serde(default)]
    pub format: String,
    #[serde(default)]
    pub version: u32,
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    pub colors: Value,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SkinPackInfo {
    pub id: String,
    pub name: String,
    pub author: Option<String>,
    pub description: Option<String>,
    pub colors: Value,
    /// 包文件绝对路径，删除时用
    pub path: String,
}

fn skins_dir() -> Result<std::path::PathBuf, String> {
    let dir = data_dir()?.join("skins");
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建皮肤目录: {e}"))?;
    Ok(dir)
}

/// 只允许字母数字和 `-` `_`，因为它同时是文件名
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 48
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// 允许 `#rgb` / `#rrggbb` / `#rrggbbaa`，也接受 rgb()/rgba()/transparent
fn looks_like_color(value: &str) -> bool {
    let v = value.trim();
    if v.is_empty() {
        return false;
    }
    if let Some(hex) = v.strip_prefix('#') {
        return matches!(hex.len(), 3 | 4 | 6 | 8) && hex.chars().all(|c| c.is_ascii_hexdigit());
    }
    let lower = v.to_ascii_lowercase();
    lower.starts_with("rgb(") || lower.starts_with("rgba(") || lower == "transparent"
}

fn validate(pack: &SkinPack) -> Result<(), String> {
    if !pack.format.is_empty() && pack.format != FORMAT {
        return Err(format!("不是 GStart 皮肤包（format={}）", pack.format));
    }
    if pack.version > VERSION {
        return Err(format!(
            "皮肤包版本 {} 高于当前支持的 {VERSION}，请升级程序",
            pack.version
        ));
    }
    if !valid_id(&pack.id) {
        return Err("皮肤 id 非法（只允许字母、数字、- 和 _）".to_string());
    }
    let name = pack.name.trim();
    if name.is_empty() || name.chars().count() > 40 {
        return Err("皮肤名称需为 1-40 个字符".to_string());
    }
    let colors = pack
        .colors
        .as_object()
        .ok_or_else(|| "缺少 colors 对象".to_string())?;
    for key in COLOR_KEYS {
        let value = colors
            .get(key)
            .and_then(|v| v.as_str())
            .ok_or_else(|| format!("缺少颜色项 {key}"))?;
        if !looks_like_color(value) {
            return Err(format!("颜色项 {key} 的取值无法识别: {value}"));
        }
    }
    Ok(())
}

fn write_pack(pack: &SkinPack) -> Result<std::path::PathBuf, String> {
    validate(pack)?;
    let path = skins_dir()?.join(format!("{}.json", pack.id));
    let mut normalized = pack.clone();
    normalized.format = FORMAT.to_string();
    normalized.version = VERSION;
    let text = serde_json::to_string_pretty(&normalized).map_err(|e| e.to_string())?;
    let temp = path.with_extension("json.tmp");
    std::fs::write(&temp, text).map_err(|e| format!("写入皮肤包失败: {e}"))?;
    std::fs::rename(&temp, &path).map_err(|e| format!("保存皮肤包失败: {e}"))?;
    Ok(path)
}

fn parse_pack(text: &str) -> Result<SkinPack, String> {
    let pack: SkinPack = serde_json::from_str(text).map_err(|e| format!("皮肤包格式错误: {e}"))?;
    validate(&pack)?;
    Ok(pack)
}

fn to_info(pack: SkinPack, path: &std::path::Path) -> SkinPackInfo {
    SkinPackInfo {
        id: pack.id,
        name: pack.name,
        author: pack.author,
        description: pack.description,
        colors: pack.colors,
        path: path.to_string_lossy().to_string(),
    }
}

/// 列出本地已安装的皮肤包（坏文件静默跳过，不让一个手改坏的文件卡住整个列表）
#[tauri::command]
pub fn list_skin_packs() -> Result<Vec<SkinPackInfo>, String> {
    let dir = skins_dir()?;
    let mut items: Vec<SkinPackInfo> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter(|e| e.path().extension().map(|x| x == "json").unwrap_or(false))
        .filter_map(|e| {
            let path = e.path();
            let text = std::fs::read_to_string(&path).ok()?;
            let pack = parse_pack(&text).ok()?;
            Some(to_info(pack, &path))
        })
        .collect();
    items.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(items)
}

/// 保存/覆盖一个皮肤包（导出到本地皮肤库）
#[tauri::command]
pub fn save_skin_pack(pack: Value) -> Result<SkinPackInfo, String> {
    let pack: SkinPack =
        serde_json::from_value(pack).map_err(|e| format!("皮肤包格式错误: {e}"))?;
    let path = write_pack(&pack)?;
    Ok(to_info(pack, &path))
}

/// 从任意路径导入皮肤包文件
#[tauri::command]
pub fn import_skin_pack(path: String) -> Result<SkinPackInfo, String> {
    let file = std::path::Path::new(&path);
    if !file.is_file() {
        return Err("皮肤包文件不存在".to_string());
    }
    let meta = std::fs::metadata(file).map_err(|e| e.to_string())?;
    if meta.len() as usize > MAX_PACK_BYTES {
        return Err("皮肤包过大（上限 128KB）".to_string());
    }
    let text = std::fs::read_to_string(file).map_err(|e| format!("读取失败: {e}"))?;
    let pack = parse_pack(&text)?;
    let saved = write_pack(&pack)?;
    Ok(to_info(pack, &saved))
}

/// 从链接下载并安装皮肤包（网络请求，放后台线程）
#[tauri::command]
pub async fn download_skin_pack(url: String) -> Result<SkinPackInfo, String> {
    crate::commands::offload(move || {
        let bytes = crate::commands::http::download(&url, MAX_PACK_BYTES)?;
        let text = String::from_utf8(bytes).map_err(|_| "皮肤包内容不是 UTF-8 文本".to_string())?;
        let pack = parse_pack(&text)?;
        let path = write_pack(&pack)?;
        Ok(to_info(pack, &path))
    })
    .await
}

/// 删除本地皮肤包（仅限 data/skins 目录内的文件）
#[tauri::command]
pub fn delete_skin_pack(id: String) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("皮肤 id 非法".to_string());
    }
    let path = skins_dir()?.join(format!("{id}.json"));
    if path.is_file() {
        std::fs::remove_file(&path).map_err(|e| format!("删除失败: {e}"))?;
    }
    Ok(())
}

/// 导出一个皮肤包（供前端「另存为」用），返回文件文本
#[tauri::command]
pub fn export_skin_text(pack: Value) -> Result<String, String> {
    let pack: SkinPack =
        serde_json::from_value(pack).map_err(|e| format!("皮肤包格式错误: {e}"))?;
    validate(&pack)?;
    let mut normalized = pack;
    normalized.format = FORMAT.to_string();
    normalized.version = VERSION;
    serde_json::to_string_pretty(&normalized).map_err(|e| e.to_string())
}

/// 当前支持的最高皮肤包版本，前端在「关于」里展示
#[tauri::command]
pub fn skin_pack_version() -> Value {
    json!({ "format": FORMAT, "version": VERSION, "colorKeys": COLOR_KEYS })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn full_colors() -> Value {
        let mut map = serde_json::Map::new();
        for key in COLOR_KEYS {
            map.insert(key.to_string(), json!("#336699"));
        }
        Value::Object(map)
    }

    fn sample(id: &str) -> SkinPack {
        SkinPack {
            format: FORMAT.to_string(),
            version: VERSION,
            id: id.to_string(),
            name: "测试皮肤".to_string(),
            author: None,
            description: None,
            colors: full_colors(),
        }
    }

    #[test]
    fn accepts_complete_pack() {
        assert!(validate(&sample("ocean")).is_ok());
    }

    #[test]
    fn rejects_bad_ids() {
        assert!(validate(&sample("../evil")).is_err());
        assert!(validate(&sample("")).is_err());
        assert!(validate(&sample("中文")).is_err());
        assert!(validate(&sample("ok_id-1")).is_ok());
    }

    #[test]
    fn rejects_missing_color() {
        let mut pack = sample("ocean");
        if let Some(map) = pack.colors.as_object_mut() {
            map.remove("menuBg");
        }
        let err = validate(&pack).unwrap_err();
        assert!(err.contains("menuBg"), "错误信息应点名缺失的键: {err}");
    }

    #[test]
    fn rejects_invalid_color_value() {
        let mut pack = sample("ocean");
        if let Some(map) = pack.colors.as_object_mut() {
            map.insert("accent".to_string(), json!("不是颜色"));
        }
        assert!(validate(&pack).is_err());
    }

    #[test]
    fn accepts_common_color_notations() {
        for value in [
            "#fff",
            "#ffff",
            "#336699",
            "#33669980",
            "rgb(1,2,3)",
            "rgba(1,2,3,0.5)",
            "transparent",
            "TRANSPARENT",
        ] {
            assert!(looks_like_color(value), "{value} 应被接受");
        }
        for value in ["", "#ggg", "#12345", "blue"] {
            assert!(!looks_like_color(value), "{value} 应被拒绝");
        }
    }

    #[test]
    fn rejects_newer_version() {
        let mut pack = sample("ocean");
        pack.version = VERSION + 1;
        assert!(validate(&pack).is_err());
    }

    #[test]
    fn parse_pack_reports_format_error() {
        assert!(parse_pack("{not json}").is_err());
    }

    #[test]
    fn round_trips_through_json() {
        let pack = sample("ocean");
        let text = serde_json::to_string(&pack).unwrap();
        let back = parse_pack(&text).unwrap();
        assert_eq!(back.id, "ocean");
        assert_eq!(back.colors.as_object().unwrap().len(), COLOR_KEYS.len());
    }
}
