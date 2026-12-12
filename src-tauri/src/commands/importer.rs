//! 批量导入：扫描开始菜单、桌面与用户指定文件夹中的快捷方式。
//!
//! 只做只读扫描，不解析 .lnk 的 COM 目标（拖慢且易失败），
//! 启动时直接交给 ShellExecute，.lnk/.url 都能正常打开。

use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Serialize, Clone)]
pub struct ScanRoot {
    pub id: String,
    pub name: String,
    pub path: String,
}

#[derive(Serialize, Clone)]
pub struct ScannedShortcut {
    pub name: String,
    /// 启动目标：.url 解析出的真实网址，其余为文件路径
    pub target: String,
    pub kind: String,
    pub source: String,
}

fn env_path(key: &str) -> Option<PathBuf> {
    std::env::var_os(key).map(PathBuf::from)
}

fn roots() -> Vec<ScanRoot> {
    let mut list = Vec::new();
    let mut push = |id: &str, name: &str, path: Option<PathBuf>| {
        if let Some(p) = path {
            if p.is_dir() {
                list.push(ScanRoot {
                    id: id.to_string(),
                    name: name.to_string(),
                    path: p.to_string_lossy().to_string(),
                });
            }
        }
    };

    push(
        "user-start-menu",
        "用户开始菜单",
        env_path("APPDATA").map(|p| p.join(r"Microsoft\Windows\Start Menu\Programs")),
    );
    push(
        "common-start-menu",
        "公共开始菜单",
        env_path("PROGRAMDATA").map(|p| p.join(r"Microsoft\Windows\Start Menu\Programs")),
    );
    push(
        "user-desktop",
        "用户桌面",
        env_path("USERPROFILE").map(|p| p.join("Desktop")),
    );
    push(
        "public-desktop",
        "公共桌面",
        env_path("PUBLIC").map(|p| p.join("Desktop")),
    );
    list
}

#[tauri::command]
pub fn get_scan_roots() -> Vec<ScanRoot> {
    roots()
}

/// 读取 .url 文件里的 URL= 行，避免把快捷方式文件本身当成目标。
fn read_url_file(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    for line in text.lines() {
        let line = line.trim();
        if let Some(rest) = line
            .strip_prefix("URL=")
            .or_else(|| line.strip_prefix("url="))
        {
            let url = rest.trim();
            if !url.is_empty() {
                return Some(url.to_string());
            }
        }
    }
    None
}

fn classify(path: &Path) -> Option<(String, String)> {
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    match ext.as_str() {
        "lnk" | "exe" | "bat" | "cmd" | "msi" => Some((
            "application".to_string(),
            path.to_string_lossy().to_string(),
        )),
        "url" => {
            let target = read_url_file(path).unwrap_or_else(|| path.to_string_lossy().to_string());
            Some(("url".to_string(), target))
        }
        _ => None,
    }
}

fn walk(dir: &Path, source: &str, depth: usize, out: &mut Vec<ScannedShortcut>) {
    if depth > 6 {
        return;
    }
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            walk(&path, source, depth + 1, out);
            continue;
        }
        let Some((kind, target)) = classify(&path) else {
            continue;
        };
        let name = path
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| target.clone());
        // 跳过 Office / 卸载入口这类噪音
        if name.contains("卸载") || name.to_lowercase().contains("uninstall") {
            continue;
        }
        out.push(ScannedShortcut {
            name,
            target,
            kind,
            source: source.to_string(),
        });
    }
}

fn dedup_and_sort(mut items: Vec<ScannedShortcut>) -> Vec<ScannedShortcut> {
    items.sort_by(|a, b| {
        a.source
            .cmp(&b.source)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    let mut seen = std::collections::HashSet::new();
    items.retain(|item| seen.insert(item.target.to_lowercase()));
    items
}

/// 扫描指定来源（roots 返回的 id，或直接传目录）。
/// 开始菜单 / 桌面是递归遍历，机械硬盘或网络盘上可能走好几秒，放到后台线程。
#[tauri::command]
pub async fn scan_shortcut_source(source: String) -> Result<Vec<ScannedShortcut>, String> {
    crate::commands::offload(move || scan_shortcut_source_blocking(source)).await
}

fn scan_shortcut_source_blocking(source: String) -> Result<Vec<ScannedShortcut>, String> {
    let root = roots()
        .into_iter()
        .find(|r| r.id == source)
        .ok_or_else(|| format!("未知来源: {source}"))?;
    let mut out = Vec::new();
    walk(Path::new(&root.path), &root.name, 0, &mut out);
    Ok(dedup_and_sort(out))
}

/// 扫描用户自选文件夹（可能很大，同样放后台线程）。
#[tauri::command]
pub async fn scan_shortcut_folder(folder: String) -> Result<Vec<ScannedShortcut>, String> {
    crate::commands::offload(move || scan_shortcut_folder_blocking(folder)).await
}

fn scan_shortcut_folder_blocking(folder: String) -> Result<Vec<ScannedShortcut>, String> {
    let path = PathBuf::from(&folder);
    if !path.is_dir() {
        return Err(format!("目录不存在: {folder}"));
    }
    let mut out = Vec::new();
    walk(&path, "自选文件夹", 0, &mut out);
    Ok(dedup_and_sort(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_supported_extensions() {
        assert_eq!(classify(Path::new("a.exe")).unwrap().0, "application");
        assert_eq!(classify(Path::new("a.lnk")).unwrap().0, "application");
        assert_eq!(classify(Path::new("a.URL")).unwrap().0, "url");
        assert!(classify(Path::new("readme.txt")).is_none());
    }

    #[test]
    fn scan_roots_returns_existing_dirs_only() {
        let roots = roots();
        assert!(roots.iter().all(|r| Path::new(&r.path).is_dir()));
    }

    /// 手动运行：cargo test scan_sources_smoke -- --ignored --nocapture
    #[test]
    #[ignore]
    fn scan_sources_smoke() {
        for root in roots() {
            let items = scan_shortcut_source_blocking(root.id.clone()).unwrap_or_default();
            eprintln!("{} -> {} 条 ({})", root.name, items.len(), root.path);
            for item in items.iter().take(3) {
                eprintln!("  {} | {} | {}", item.name, item.kind, item.target);
            }
        }
    }

    #[test]
    fn dedups_by_target_case_insensitively() {
        let make = |name: &str, target: &str| ScannedShortcut {
            name: name.into(),
            target: target.into(),
            kind: "application".into(),
            source: "桌面".into(),
        };
        let items = dedup_and_sort(vec![make("B", "C:\\A.EXE"), make("A", "c:\\a.exe")]);
        assert_eq!(items.len(), 1);
    }
}
