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
use tauri::State;

use crate::AppState;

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

/// 候选基准目录（按顺序回退）：
/// 1. 用户在设置里配的 `relativeBaseDir`（VStart 安装目录）
/// 2. 程序自身的数据目录（exe 旁的 data）
///
/// 这样把 VStart 软件拷进数据目录也能找到；绝对路径不参与，原样返回。
pub fn candidate_bases(db: &crate::db::Database) -> Vec<String> {
    let mut out = Vec::new();
    let configured = base_dir(db);
    if !configured.trim().is_empty() {
        out.push(configured);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let data = parent.join("data");
            let s = data.to_string_lossy().to_string();
            if !out.iter().any(|x| x.eq_ignore_ascii_case(&s)) {
                out.push(s);
            }
        }
    }
    out
}

/// 解析相对目标，按候选基准目录依次尝试：
/// 选第一个「拼上后确实存在」的绝对路径；都不存在时退回第一个候选，
/// 让 ShellExecute 报出包含真实路径的可读错误。
pub fn resolve_stored_candidates(raw: &str, bases: &[String]) -> String {
    let trimmed = raw.trim_start();
    let Some(rest) = trimmed.strip_prefix(REL_PREFIX) else {
        return raw.to_string(); // 绝对路径 / URL / 系统命令：原样支持
    };
    if bases.is_empty() {
        return raw.to_string();
    }
    let rest = rest.trim_start_matches(['/', '\\']).replace('/', "\\");
    for base in bases {
        let candidate = if rest.is_empty() {
            base.trim_end_matches(['/', '\\']).to_string()
        } else {
            format!("{}\\{rest}", base.trim_end_matches(['/', '\\']))
        };
        if Path::new(&candidate).exists() {
            return candidate;
        }
    }
    // 都不存在：用第一个候选拼出路径，便于用户从报错里看清在找哪里
    let base = &bases[0];
    if rest.is_empty() {
        base.trim_end_matches(['/', '\\']).to_string()
    } else {
        format!("{}\\{rest}", base.trim_end_matches(['/', '\\']))
    }
}

/// 前端在需要真实路径的场合（提取图标等）调用：把相对目标按同一套规则还原。
#[tauri::command]
pub fn resolve_target_path(target: String, state: State<AppState>) -> Result<String, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let bases = candidate_bases(&db);
    Ok(resolve_stored_candidates(&target, &bases))
}

/// 判断是否为相对路径存储值。
pub fn is_relative(raw: &str) -> bool {
    raw.trim_start().starts_with(REL_PREFIX)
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

    fn bases(base: &str) -> Vec<String> {
        vec![base.to_string()]
    }

    #[test]
    fn resolve_relative_against_base() {
        assert_eq!(
            resolve_stored_candidates("./soft/QQ.exe", &bases("D:\\VStart")),
            "D:\\VStart\\soft\\QQ.exe"
        );
        assert_eq!(
            resolve_stored_candidates("./soft\\QQ.exe", &bases("D:\\VStart\\")),
            "D:\\VStart\\soft\\QQ.exe"
        );
        assert_eq!(resolve_stored_candidates("./", &bases("D:\\VStart")), "D:\\VStart");
    }

    #[test]
    fn resolve_leaves_non_relative_untouched() {
        let b = bases("D:\\VStart");
        assert_eq!(resolve_stored_candidates("C:\\Windows\\notepad.exe", &b), "C:\\Windows\\notepad.exe");
        assert_eq!(resolve_stored_candidates("notepad.exe", &b), "notepad.exe");
        assert_eq!(resolve_stored_candidates("https://example.com", &b), "https://example.com");
    }

    #[test]
    fn resolve_without_base_keeps_relative_value() {
        assert_eq!(resolve_stored_candidates("./soft/QQ.exe", &[]), "./soft/QQ.exe");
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
        // 目标文件可能不存在，多 base 版会回退到首选拼出同一路径
        assert_eq!(resolve_stored_candidates(&rel, &bases(base)), abs);
    }

    #[test]
    fn is_relative_detects_prefix() {
        assert!(is_relative("./a"));
        assert!(is_relative("  ./a"));
        assert!(!is_relative("D:\\a"));
        assert!(!is_relative("notepad.exe"));
    }

    #[test]
    fn candidates_pick_first_existing_base() {
        use std::fs;
        let root = std::env::temp_dir().join(format!("gstart-paths-test-{}", std::process::id()));
        let base_a = root.join("vstart");
        let base_b = root.join("data");
        fs::create_dir_all(base_a.join("soft")).unwrap();
        fs::create_dir_all(base_b.join("soft")).unwrap();
        let only_in_b = base_b.join("soft").join("B.exe");
        fs::write(&only_in_b, b"x").unwrap();

        let bases = vec![
            base_a.to_string_lossy().to_string(),
            base_b.to_string_lossy().to_string(),
        ];

        // 只在第二候选存在时，回退到第二候选
        let rel = format!("./soft/{}", "B.exe");
        assert_eq!(
            resolve_stored_candidates(&rel, &bases),
            only_in_b.to_string_lossy().to_string()
        );

        // 都不存在时用第一候选拼出可读路径
        let missing = "./soft/NOPE.exe";
        let got = resolve_stored_candidates(missing, &bases);
        assert!(got.contains("vstart"), "应回退到第一候选：{got}");
        assert!(got.contains("NOPE.exe"));

        // 绝对路径原样
        assert_eq!(
            resolve_stored_candidates("C:\\abs\\tool.exe", &bases),
            "C:\\abs\\tool.exe"
        );

        fs::remove_dir_all(&root).ok();
    }
}
