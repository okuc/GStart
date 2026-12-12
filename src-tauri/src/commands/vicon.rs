//! 音速启动（VStart）图标缓存库的读取。
//!
//! ## 为什么需要它
//! VStart 并不在显示时去读 exe 图标，而是把每个快捷方式的图标缓存在安装目录下：
//! - `VIcon.VDB` —— 图标数据池
//! - `VIcon.idx` —— 文本索引
//!
//! 所以即使目标程序被移动或删除，VStart 仍能显示当年的图标。
//! GStart 是实时提取，路径一失效就是空白，这是「VStart 有图标、我们没有」的根本原因。
//! 导入时把这份缓存作为兜底，能补齐大部分失效路径的图标。
//!
//! ## 格式
//! `VIcon.idx`：GBK 文本，每行一条
//! ```text
//! <数字ID><名称><图标序号>|<VDB 字节偏移>
//! 2759988213idea641|16387
//! ```
//!
//! `VIcon.VDB`：无文件头的原始 BGRA 像素块，长度即尺寸
//! - 1024 字节 = 16×16×4
//! - 4096 字节 = 32×32×4

use std::path::Path;

/// 索引里一条记录
#[derive(Debug, Clone)]
struct Entry {
    /// idx 里的原始名（含数字 ID 与末尾序号）
    raw_name: String,
    offset: usize,
    size: usize,
}

pub struct VIconCache {
    entries: Vec<Entry>,
    vdb: Vec<u8>,
}

/// 读不到缓存的原因，导入报告里要据此给用户不同提示。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoadError {
    /// 目录下没有 VIcon.idx / VIcon.VDB
    Missing,
    /// 文件被占用（音速启动正在运行，它是独占打开的）
    Locked,
    /// 读到了但内容不可用
    Corrupt,
}

impl LoadError {
    /// 只说「读不到的原因」，不带操作建议——导入与刷新两处的下一步动作不一样，
    /// 各自拼上更贴切的话（见 `fill_icons` 与 `refresh_all_icons_blocking`）。
    pub fn message(self) -> &'static str {
        match self {
            LoadError::Missing => "未找到音速启动的图标缓存（VIcon.VDB）",
            LoadError::Locked => "音速启动正在运行，图标缓存（VIcon.VDB）被它独占，读不到",
            LoadError::Corrupt => "音速启动的图标缓存格式无法识别",
        }
    }
}

impl VIconCache {
    /// 从 VStart 安装目录加载缓存。文件不存在或不可读都只返回错误，不 panic。
    pub fn load(install_dir: &str) -> Result<Self, LoadError> {
        let dir = Path::new(install_dir);
        let idx_path = dir.join("VIcon.idx");
        let vdb_path = dir.join("VIcon.VDB");
        if !idx_path.exists() || !vdb_path.exists() {
            return Err(LoadError::Missing);
        }

        let idx_bytes = std::fs::read(&idx_path).map_err(classify)?;
        let vdb = std::fs::read(&vdb_path).map_err(classify)?;
        if vdb.len() < 1024 {
            return Err(LoadError::Corrupt);
        }

        // 索引是 GBK，按 GBK 解；失败再退回宽松替换，宁可少匹配也不要整体丢弃
        let text = decode_gbk(&idx_bytes);
        let mut raw: Vec<(String, usize)> = Vec::new();
        for line in text.split(['\r', '\n']) {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            let Some((name, off)) = line.rsplit_once('|') else {
                continue;
            };
            let Ok(offset) = off.trim().parse::<usize>() else {
                continue;
            };
            if offset >= vdb.len() {
                continue;
            }
            raw.push((name.trim().to_string(), offset));
        }
        if raw.is_empty() {
            return Err(LoadError::Corrupt);
        }

        // 条目长度 = 下一条的偏移 - 本条偏移；最后一条到文件尾
        raw.sort_by_key(|(_, off)| *off);
        let mut entries = Vec::with_capacity(raw.len());
        for i in 0..raw.len() {
            let (name, offset) = raw[i].clone();
            let end = raw.get(i + 1).map(|(_, o)| *o).unwrap_or(vdb.len());
            let size = end.saturating_sub(offset);
            entries.push(Entry {
                raw_name: name,
                offset,
                size,
            });
        }

        Ok(Self { entries, vdb })
    }

    /// 优先用调用方给的目录，找不到再探常见安装位置；把「为什么没读到」一并带出来。
    ///
    /// 老版本的导入没有记下音速启动目录，用户直接点「缓存图标」时靠这一步兜底，
    /// 否则那些失效路径永远补不上图标。
    ///
    /// 典型场景：音速启动正在运行、独占着 `VIcon.VDB`，这时缓存用不上，
    /// 界面必须告诉用户「退出它再点一次」，否则只会看到一个「N 个未提取到」的数字。
    pub fn discover_with_reason(hint: Option<&str>) -> (Option<Self>, Option<LoadError>) {
        let mut hint_err = None;
        if let Some(dir) = hint {
            match Self::load(dir) {
                Ok(cache) => return (Some(cache), None),
                // 记下的目录已被挪走，不算结论，继续探别处
                Err(LoadError::Missing) => {}
                Err(e) => hint_err = Some(e),
            }
        }
        let mut other_err = None;
        for dir in candidate_dirs() {
            match Self::load(&dir) {
                // 找到了别处的音速启动缓存，先按它来（名称匹配本身有前缀/后缀约束，误配风险低）
                Ok(cache) => return (Some(cache), None),
                Err(LoadError::Missing) => {}
                // 目录在、但读不了：这才是要给用户看的原因
                Err(e) => other_err = Some(e),
            }
        }
        (None, hint_err.or(other_err))
    }

    /// 按快捷方式名称查图标，返回可直接入库的 PNG data URL。
    ///
    /// 索引里的名字形如 `<10 位数字>idea64<序号>`，所以用「包含 + 尾部最多一个字符」
    /// 来判定，避免去首尾数字时误伤 `idea64`、`7-Zip` 这类本身带数字的名称。
    pub fn icon_for(&self, name: &str) -> Option<String> {
        let target = name.trim().to_lowercase();
        if target.is_empty() {
            return None;
        }
        self.entries
            .iter()
            .find(|e| name_matches(&e.raw_name, &target))
            .and_then(|e| self.decode(e))
    }

    fn decode(&self, entry: &Entry) -> Option<String> {
        let side = match entry.size {
            1024 => 16u32,
            4096 => 32u32,
            _ => return None,
        };
        let need = (side * side * 4) as usize;
        let slice = self.vdb.get(entry.offset..entry.offset + need)?;

        // BGRA -> RGBA
        let mut rgba = Vec::with_capacity(need);
        for px in slice.chunks_exact(4) {
            rgba.extend_from_slice(&[px[2], px[1], px[0], px[3]]);
        }

        // 16×16 是多数条目，统一放大到 32×32，和实时提取的尺寸一致，
        // 避免前端在小图标位上做二次缩放导致边缘更糊。
        if side == 16 {
            let img = image::RgbaImage::from_raw(16, 16, rgba)?;
            let big = image::imageops::resize(&img, 32, 32, image::imageops::FilterType::Triangle);
            return crate::commands::icons::encode_png_data_url(big.into_raw(), 32, 32).ok();
        }
        crate::commands::icons::encode_png_data_url(rgba, side, side).ok()
    }
}

/// 索引名与目标名是否对应。
///
/// 允许前缀是数字 ID、后缀是「图标序号」（通常 1 个字符）。
fn name_matches(raw_name: &str, lower_target: &str) -> bool {
    let lower = raw_name.to_lowercase();
    let Some(pos) = lower.rfind(lower_target) else {
        return false;
    };
    // 前缀必须非空（那是数字 ID），后缀最多一个字符（图标序号）
    pos > 0 && lower.len() - (pos + lower_target.len()) <= 1
}

/// 索引是 GBK 文本；先按 GBK 解，解码失败的字节用替换字符兜底，
/// 只要名称里的 ASCII 部分完好就还能匹配。
fn decode_gbk(bytes: &[u8]) -> String {
    crate::commands::vstart::gbk_to_string(bytes)
}

fn classify(err: std::io::Error) -> LoadError {
    match err.kind() {
        std::io::ErrorKind::NotFound => LoadError::Missing,
        std::io::ErrorKind::PermissionDenied => LoadError::Locked,
        _ => {
            // Windows 共享冲突是 ERROR_SHARING_VIOLATION(32)
            if err.raw_os_error() == Some(32) {
                LoadError::Locked
            } else {
                LoadError::Corrupt
            }
        }
    }
}

/// 常见的音速启动安装位置，按命中概率排序。
fn candidate_dirs() -> Vec<String> {
    let mut out = Vec::new();
    for var in ["ProgramFiles(x86)", "ProgramFiles"] {
        if let Ok(base) = std::env::var(var) {
            out.push(format!("{base}\\VStart"));
        }
    }
    for drive in ["C", "D", "E", "F"] {
        out.push(format!("{drive}:\\Program Files (x86)\\VStart"));
        out.push(format!("{drive}:\\Program Files\\VStart"));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_name_with_id_and_index_suffix() {
        assert!(name_matches("2759988213idea641", "idea64"));
        assert!(name_matches(
            "29draw.io-21.6.5-windows-no-installer1",
            "draw.io-21.6.5-windows-no-installer"
        ));
        assert!(name_matches("27281442737-Zip1", "7-zip"));
        assert!(name_matches("275958290PicPickPortable1", "picpickportable"));
    }

    #[test]
    fn rejects_name_that_is_only_partial_or_has_no_id() {
        // 后缀超过一个字符：不是这条记录（多图标序号只占 1 位）
        assert!(!name_matches("2759988213idea6412", "idea64"));
        // 没有数字 ID 前缀（pos == 0）：宁可漏也不要错配
        assert!(!name_matches("idea641", "idea64"));
        // 完全不相干
        assert!(!name_matches("275930JianyingPro1", "premiere"));
        // 序号 2 的同名图标仍应命中（VStart 会给多图标程序编号）
        assert!(name_matches("2759988213idea642", "idea64"));
    }

    #[test]
    fn decodes_16x16_block_to_png() {
        let vdb: Vec<u8> = vec![0u8, 0, 255, 255].repeat(16 * 16); // 纯红 BGRA
        let cache = VIconCache {
            entries: vec![Entry {
                raw_name: "2759988213idea641".to_string(),
                offset: 0,
                size: 1024,
            }],
            vdb,
        };
        let url = cache.icon_for("idea64").expect("should decode");
        assert!(url.starts_with("data:image/png;base64,"));
        // 放大到 32x32 后 PNG 明显大于 16x16 直出
        assert!(url.len() > 100);
    }

    #[test]
    fn skips_unknown_block_size() {
        let vdb = vec![0u8; 2048];
        let cache = VIconCache {
            entries: vec![Entry {
                raw_name: "x1".to_string(),
                offset: 0,
                size: 1536, // 不是 16x16 也不是 32x32
            }],
            vdb,
        };
        assert!(cache.icon_for("x").is_none());
    }

    #[test]
    fn missing_dir_reports_missing() {
        let err = VIconCache::load("Z:\\definitely-not-here").err().unwrap();
        assert_eq!(err, LoadError::Missing);
    }

    /// 手动运行：cargo test --lib parses_real_vstart_index -- --ignored --nocapture
    /// 用本机音速启动真实的 VIcon.idx 验证名称解析与匹配（VDB 用合成像素，
    /// 因为运行中的 VStart 会独占那个文件）。
    #[test]
    #[ignore]
    fn parses_real_vstart_index() {
        let src = Path::new(r"D:\Program Files (x86)\VStart\VIcon.idx");
        if !src.exists() {
            println!("跳过：本机没有音速启动");
            return;
        }
        let dir = std::env::temp_dir().join("gstart_vicon_probe");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::copy(src, dir.join("VIcon.idx")).unwrap();

        // 造一个够长的 VDB，像素填满不透明色，只为验证偏移与尺寸判断
        let text = decode_gbk(&std::fs::read(dir.join("VIcon.idx")).unwrap());
        let mut max_off = 0usize;
        for line in text.split(['\r', '\n']) {
            if let Some((_, off)) = line.trim().rsplit_once('|') {
                if let Ok(o) = off.trim().parse::<usize>() {
                    max_off = max_off.max(o);
                }
            }
        }
        std::fs::write(dir.join("VIcon.VDB"), vec![200u8; max_off + 4096]).unwrap();

        let cache = VIconCache::load(dir.to_string_lossy().as_ref()).expect("应能加载");
        println!("索引条目数: {}", cache.entries.len());
        assert!(cache.entries.len() > 100, "真实索引应有上百条");

        for name in [
            "idea64",
            "PixPin",
            "JianyingPro",
            "EdrawMax",
            "draw.io-21.6.5-windows-no-installer",
            // 目标目录已被挪走的真实案例：Trae 从 C:\Trae 搬到 D:\Trae，FileHamster 已卸载，
            // 只剩音速启动缓存里这一份图标
            "Trae",
            "FileHamster",
        ] {
            let hit = cache.icon_for(name);
            println!("  {name} -> {}", hit.as_ref().map(|u| u.len()).unwrap_or(0));
            assert!(hit.is_some(), "应命中 {name}");
        }
        // 不存在的名字不能误配
        assert!(cache.icon_for("definitely-not-a-real-app").is_none());

        std::fs::remove_dir_all(&dir).ok();
    }
}
