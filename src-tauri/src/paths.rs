//! 相对路径支持。
//!
//! 约定：快捷方式的目标（以及工作目录）如果以 `./` 开头，表示相对于
//! 「相对路径基准目录」——通常由音速启动导入时写入（即 VStart 安装目录）。
//! 不带 `./` 前缀的一律按原样处理（绝对路径、URL、系统命令、内置项），
//! 因此老数据完全兼容，无需迁移。
//!
//! 这样整个 VStart 目录挪到别的盘/别的机器后，只要在设置里改一次基准目录，
//! 所有导入的快捷方式都能继续启动，不必逐条改绝对路径。

use std::path::{Component, Path, PathBuf};

/// 相对路径前缀。用 `./` 而不是裸相对路径，是为了和 `notepad.exe`
/// 这类靠 PATH 查找的系统命令区分开。
pub const REL_PREFIX: &str = "./";

/// 从数据库读基准目录；未设置时返回空串。
pub fn base_dir(db: &crate::db::Database) -> String {
    db.get_config("relativeBaseDir")
        .ok()
        .flatten()
        .unwrap_or_default()
}

/// 判断是否为相对路径存储值。
pub fn is_relative(raw: &str) -> bool {
    raw.trim_start().starts_with(REL_PREFIX)
}

/// 把存储值解析成可执行的真实路径。
///
/// - `./a/b.exe` → 基准目录 + `a\b.exe`
/// - 其他（绝对路径 / URL / 系统命令 / 内置项）→ 原样返回
///
/// 前置：调用方保证传入的是路径类目标；URL 分支不会走到这里。
pub fn resolve_stored(raw: &str, base: &str) -> String {
    let trimmed = raw.trim_start();
    let Some(rest) = trimmed.strip_prefix(REL_PREFIX) else {
        return raw.to_string();
    };
    if base.trim().is_empty() {
        // 基准目录没配好：保留原值，让 ShellExecute 报出可读的错误
        return raw.to_string();
    }
    let rest = rest.trim_start_matches(['/', '\\']).replace('/', "\\");
    if rest.is_empty() {
        return base.trim_end_matches(['/', '\\']).to_string();
    }
    format!("{}\\{rest}", base.trim_end_matches(['/', '\\']))
}

/// 把绝对路径转为相对基准目录的存储值。
///
/// 仅当目标位于基准目录之下（同一盘符、逐段匹配）时才转换，否则返回 None
/// 保持原样——像 `C:\Windows\System32\notepad.exe` 这种系统文件不能相对化。
/// Windows 路径大小写不敏感，因此统一按小写比较，但返回时保留原始大小写。
pub fn to_relative(abs: &str, base: &str) -> Option<String> {
    if base.trim().is_empty() || is_relative(abs) {
        return None;
    }
    // URL / 系统命令 / 内置项不参与相对化
    let a = abs.trim();
    if a.is_empty()
        || a.contains("://")
        || a.starts_with('#')
        || a.starts_with('!')
        || a.starts_with('>')
    {
        return None;
    }

    let abs_path = PathBuf::from(a);
    let base_path = PathBuf::from(base.trim());

    // 盘符必须一致（Windows 下 Path::strip_prefix 对盘符大小写敏感）
    let abs_letter = drive_of(&abs_path)?;
    let base_letter = drive_of(&base_path)?;
    if !abs_letter.eq_ignore_ascii_case(&base_letter) {
        return None;
    }

    // 逐段比较，忽略大小写
    let abs_parts: Vec<_> = abs_path.components().collect();
    let base_parts: Vec<_> = base_path.components().collect();
    if abs_parts.len() <= base_parts.len() {
        return None; // 目标等于或浅于基准，不做相对化
    }
    for (a_part, b_part) in base_parts.iter().zip(abs_parts.iter()) {
        if a_part.as_os_str().to_string_lossy().to_lowercase()
            != b_part.as_os_str().to_string_lossy().to_lowercase()
        {
            return None;
        }
    }

    let rest: Vec<String> = abs_parts[base_parts.len()..]
        .iter()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect();
    Some(format!("{REL_PREFIX}{}", rest.join("/")))
}

fn drive_of(p: &Path) -> Option<String> {
    let mut comps = p.components();
    let first = comps.next()?;
    match first {
        Component::Prefix(prefix) => Some(prefix.as_os_str().to_string_lossy().to_string()),
        // 非 Windows（测试环境）下没有盘符，用根作为「同一盘」的标记
        Component::RootDir => Some("/".to_string()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_relative_against_base() {
        assert_eq!(
            resolve_stored("./soft/QQ.exe", "D:\\VStart"),
            "D:\\VStart\\soft\\QQ.exe"
        );
        assert_eq!(
            resolve_stored("./soft\\QQ.exe", "D:\\VStart\\"),
            "D:\\VStart\\soft\\QQ.exe"
        );
        assert_eq!(resolve_stored("./", "D:\\VStart"), "D:\\VStart");
    }

    #[test]
    fn resolve_leaves_non_relative_untouched() {
        assert_eq!(resolve_stored("C:\\Windows\\notepad.exe", "D:\\VStart"), "C:\\Windows\\notepad.exe");
        assert_eq!(resolve_stored("notepad.exe", "D:\\VStart"), "notepad.exe");
        assert_eq!(resolve_stored("https://example.com", "D:\\VStart"), "https://example.com");
    }

    #[test]
    fn resolve_without_base_keeps_relative_value() {
        assert_eq!(resolve_stored("./soft/QQ.exe", ""), "./soft/QQ.exe");
    }

    #[test]
    fn to_relative_converts_only_under_base() {
        assert_eq!(
            to_relative("D:\\VStart\\soft\\QQ.exe", "D:\\VStart"),
            Some("./soft/QQ.exe".to_string())
        );
        // 大小写不敏感
        assert_eq!(
            to_relative("d:\\vstart\\soft\\QQ.exe", "D:\\VStart"),
            Some("./soft/QQ.exe".to_string())
        );
        // 基准目录外的绝对路径不动
        assert_eq!(to_relative("C:\\Windows\\notepad.exe", "D:\\VStart"), None);
        // 浅于基准的不动
        assert_eq!(to_relative("D:\\VStart", "D:\\VStart"), None);
        // URL / 系统命令 / 内置项不动
        assert_eq!(to_relative("https://example.com", "D:\\VStart"), None);
        assert_eq!(to_relative("notepad.exe", "D:\\VStart"), None);
        assert_eq!(to_relative("#ShutDown", "D:\\VStart"), None);
        // 已经是相对值不重复转换
        assert_eq!(to_relative("./soft/QQ.exe", "D:\\VStart"), None);
    }

    #[test]
    fn round_trip() {
        let base = "D:\\VStart";
        let abs = "D:\\VStart\\soft\\QQ.exe";
        let rel = to_relative(abs, base).unwrap();
        assert_eq!(resolve_stored(&rel, base), abs);
    }

    #[test]
    fn is_relative_detects_prefix() {
        assert!(is_relative("./a"));
        assert!(is_relative("  ./a"));
        assert!(!is_relative("D:\\a"));
        assert!(!is_relative("notepad.exe"));
    }
}
