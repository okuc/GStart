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

// ---------------------------------------------------------------------------
// 裸命令名 → 真实路径
//
// VStart 数据里很常见只写程序名的条目：`calc.exe`、`cmd.exe`、`devmgmt.msc`、
// `msconfig`……它们交给 ShellExecute 能正常启动（按 System32 / PATH 搜索），
// 但**按路径取图标时必然为空**——文件在当前目录、PATH 里根本不存在。
//
// 因此这里只服务「需要真实路径」的场合（图标提取），启动流程仍然走
// ShellExecute，不做任何改写：万一我们的查找顺序和系统不一致，也不会
// 把一条本来能启动的条目改坏。
// ---------------------------------------------------------------------------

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

/// 打开目标所在文件夹并选中该文件（右键「打开文件位置」）。
///
/// 与前端自己截字符串不同：这里先按同一套规则把相对目标还原成真实路径，
/// 再去引号、展开环境变量，最后用 `explorer /select,"完整路径"` 打开。
/// 网址、系统命令、找不到实体的目标返回 Err，让前端弹出可见提示而不是静默失败。
#[tauri::command]
pub fn open_file_location(target: String, state: State<AppState>) -> Result<(), String> {
    // URL / 内置项没有实体文件
    let trimmed = target.trim();
    if !has_openable_entity(trimmed) {
        return Err("该项没有实体文件，无法打开所在目录".to_string());
    }

    let db = state.db.lock().map_err(|e| e.to_string())?;
    let bases = candidate_bases(&db);
    let resolved = resolve_stored_candidates(trimmed, &bases);
    let clean = expand_env_vars(&strip_wrapping_quotes(&resolved));

    // 必须是磁盘上确实存在的路径，才谈得上「所在文件夹」
    let path = std::path::Path::new(&clean);
    if !path.is_absolute() || !path.exists() {
        return Err(format!(
            "找不到目标文件，无法打开所在目录：{}",
            if clean.is_empty() {
                "(空路径)"
            } else {
                &clean
            }
        ));
    }

    // explorer /select, 需要用引号包住完整路径，避免空格/中文被拆开
    let args = explorer_select_args(&clean);
    crate::launcher::shell_open("explorer.exe", None, Some(&args), None, false)
        .map_err(|e| e.message())
}

/// 生成 `explorer.exe /select,` 的参数串。整段路径用引号包裹，
/// 否则 `C:\Program Files\x.exe` 这类带空格路径会被 explorer 拆成多个参数，
/// 表现为「点了没反应」——正是旧实现前端手截目录再 open 的坑。
pub fn explorer_select_args(path: &str) -> String {
    format!("/select,\"{}\"", path)
}

/// 目标是否有实体文件可打开所在目录。网址、内置指令没有实体，应直接拒绝。
pub fn has_openable_entity(target: &str) -> bool {
    let t = target.trim();
    !t.is_empty()
        && !t.contains("://")
        && !t.starts_with('#')
        && !t.starts_with('!')
        && !t.starts_with('>')
}

/// 判断是否为相对路径存储值。
pub fn is_relative(raw: &str) -> bool {
    raw.trim_start().starts_with(REL_PREFIX)
}

/// 去掉包裹在路径外面的引号和首尾空白。
///
/// 老数据里很常见：VStart 的目标字段会带一对引号，用户从「属性」里复制路径
/// 也常常把引号一起贴进来。这些引号如果原样交给 ShellExecute，会被当成
/// 文件名的一部分，于是明明存在的程序也报「找不到文件」（错误码 2）；
/// 交给 `cmd /c start` 更糟，命令行会被引号撑成 `"""D:\..."""` 直接解析失败。
///
/// Windows 文件名本身不允许引号，所以只要首尾成对/残缺的引号都可以安全剥掉。
pub fn strip_wrapping_quotes(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    loop {
        let t = s.trim();
        let mut next: Option<String> = None;
        for (l, r) in [('"', '"'), ('\'', '\''), ('“', '”')] {
            if t.len() > l.len_utf8() + r.len_utf8() && t.starts_with(l) && t.ends_with(r) {
                next = Some(t[l.len_utf8()..t.len() - r.len_utf8()].trim().to_string());
                break;
            }
        }
        match next {
            Some(v) => s = v,
            None => break,
        }
    }
    // 只剩一侧（复制时截断）也去掉
    s.trim_matches(&['"', '\'', '“', '”'][..])
        .trim()
        .to_string()
}

/// 展开 `%VAR%` 形式的环境变量；未知变量与不成对的百分号原样保留。
///
/// 只用于需要真实路径的场合（图标提取），所以不做大小写归一、也不去引号。
pub fn expand_env_vars(raw: &str) -> String {
    if !raw.contains('%') {
        return raw.to_string();
    }
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(start) = rest.find('%') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        match after.find('%') {
            // 只有 %NAME% 这种像变量名的才替换，`100%\a` 里的单撇不吞字符
            Some(end) if end > 0 && !after[..end].contains(['\\', '/', ':']) => {
                let name = &after[..end];
                match std::env::var(name) {
                    Ok(v) => out.push_str(&v),
                    Err(_) => {
                        out.push('%');
                        out.push_str(name);
                        out.push('%');
                    }
                }
                rest = &after[end + 1..];
            }
            _ => {
                out.push('%');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// 补全扩展名时的兜底（在 PATHEXT 之后追加，覆盖面板/管理工具这类非常规项）
const COMMAND_EXTS: [&str; 6] = [".exe", ".com", ".bat", ".cmd", ".msc", ".cpl"];

/// 裸命令名可能对应的文件名：本身带扩展名就只试它一个，
/// 否则按 PATHEXT（系统真实规则）再补上 COMMAND_EXTS。
fn command_file_names(name: &str) -> Vec<String> {
    if Path::new(name).extension().is_some() {
        return vec![name.to_string()];
    }
    let mut exts: Vec<String> = Vec::new();
    if let Ok(pathext) = std::env::var("PATHEXT") {
        for e in pathext
            .split(';')
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            let e = e.to_lowercase();
            if !exts.contains(&e) {
                exts.push(e);
            }
        }
    }
    for e in COMMAND_EXTS {
        let e = e.to_string();
        if !exts.contains(&e) {
            exts.push(e);
        }
    }
    exts.iter().map(|e| format!("{name}{e}")).collect()
}

/// 按目录顺序、再按扩展名顺序找第一个存在的文件。
fn find_in_dirs(name: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    let names = command_file_names(name);
    for dir in dirs {
        for file in &names {
            let candidate = dir.join(file);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// 裸命令名的查找目录，顺序对齐 Windows 的 SearchPath：
/// System32 → SysWOW64 → Windows 根 → 程序自身目录 → PATH 各项。
/// 重复项（PATH 里常有 System32）按大小写不敏感去重。
fn command_search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    let push = |p: PathBuf, dirs: &mut Vec<PathBuf>| {
        if p.as_os_str().is_empty() {
            return;
        }
        let key = p.to_string_lossy().to_lowercase();
        if !dirs
            .iter()
            .any(|d| d.to_string_lossy().to_lowercase() == key)
        {
            dirs.push(p);
        }
    };

    let root = std::env::var("SystemRoot")
        .or_else(|_| std::env::var("windir"))
        .unwrap_or_else(|_| "C:\\Windows".to_string());
    let root = PathBuf::from(root);
    push(root.join("System32"), &mut dirs);
    push(root.join("SysWOW64"), &mut dirs);
    push(root.clone(), &mut dirs);

    // 免安装的小工具常被放在软件自己旁边，用户就只写了 `tool.exe`
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            push(parent.to_path_buf(), &mut dirs);
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        push(cwd, &mut dirs);
    }
    if let Ok(path) = std::env::var("PATH") {
        for entry in path.split(';').map(|s| s.trim()).filter(|s| !s.is_empty()) {
            push(PathBuf::from(entry.trim_matches('"')), &mut dirs);
        }
    }
    dirs
}

/// 把「只写了程序名」的目标还原成真实文件路径。
///
/// 返回 `None` 表示「这不是裸命令名，或确实找不到」——两种情况都应交回原流程，
/// 让 ShellExecute / 原报错照旧处理。已经带分隔符或盘符的路径不做任何猜测，
/// 只有展开环境变量后确实存在时才返回。
pub fn resolve_command_path(raw: &str) -> Option<String> {
    let cleaned = strip_wrapping_quotes(raw);
    let expanded = expand_env_vars(&cleaned);
    let s = expanded.trim();
    if s.is_empty()
        || s.contains("://")
        || s.starts_with('#')
        || s.starts_with('!')
        || s.starts_with('>')
    {
        return None;
    }
    if s.contains('\\') || s.contains('/') || s.contains(':') {
        return Path::new(s).is_file().then(|| s.to_string());
    }
    find_in_dirs(s, &command_search_dirs())
        .or_else(|| app_paths_lookup(s))
        .map(|p| p.to_string_lossy().to_string())
}

/// 注册表 App Paths 兜底：ShellExecute 能启动 `chrome.exe`、`msedge.exe`
/// 靠的就是这个键，它们既不在 System32 也不在 PATH 里。
#[cfg(target_os = "windows")]
fn app_paths_lookup(name: &str) -> Option<PathBuf> {
    let stem = if Path::new(name).extension().is_some() {
        name.to_string()
    } else {
        format!("{name}.exe")
    };
    let subkey = format!("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\{stem}");
    for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        if let Some(value) = read_default_string(hive, &subkey) {
            let p = PathBuf::from(value.trim().trim_matches('"'));
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

#[cfg(not(target_os = "windows"))]
fn app_paths_lookup(_name: &str) -> Option<PathBuf> {
    None
}

#[cfg(target_os = "windows")]
use windows_sys::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};

/// 读注册表某个键的默认值（REG_SZ）。任何一步失败都返回 None，
/// 注册表读不到不该影响图标提取本身。
#[cfg(target_os = "windows")]
fn read_default_string(
    hive: windows_sys::Win32::System::Registry::HKEY,
    subkey: &str,
) -> Option<String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, KEY_QUERY_VALUE,
    };

    let wide = |s: &str| -> Vec<u16> {
        OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    };
    let sub = wide(subkey);
    let mut key: windows_sys::Win32::System::Registry::HKEY = std::ptr::null_mut();
    unsafe {
        if RegOpenKeyExW(hive, sub.as_ptr(), 0, KEY_QUERY_VALUE, &mut key) != 0 {
            return None;
        }
        let mut buf = vec![0u8; 1024];
        let mut len = buf.len() as u32;
        let status = RegQueryValueExW(
            key,
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            buf.as_mut_ptr(),
            &mut len,
        );
        RegCloseKey(key);
        if status != 0 || len < 2 {
            return None;
        }
        let units: Vec<u16> = buf[..len as usize]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .take_while(|c| *c != 0)
            .collect();
        let s = String::from_utf16_lossy(&units);
        if s.trim().is_empty() {
            None
        } else {
            Some(s)
        }
    }
}

/// 按候选基准目录依次尝试，把绝对路径转成 `./` 存储值。
/// 候选顺序与解析时一致：先设置里的基准目录，再程序 data 目录。
pub fn to_relative_with_bases(target: &str, bases: &[String]) -> Option<String> {
    bases.iter().find_map(|base| to_relative(target, base))
}

/// 编辑属性里一键「转为相对」：用当前候选基准目录判断能否相对化。
#[tauri::command]
pub fn to_relative_path(target: String, state: State<AppState>) -> Result<Option<String>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    Ok(to_relative_with_bases(&target, &candidate_bases(&db)))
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
        assert_eq!(
            resolve_stored_candidates("./", &bases("D:\\VStart")),
            "D:\\VStart"
        );
    }

    #[test]
    fn resolve_leaves_non_relative_untouched() {
        let b = bases("D:\\VStart");
        assert_eq!(
            resolve_stored_candidates("C:\\Windows\\notepad.exe", &b),
            "C:\\Windows\\notepad.exe"
        );
        assert_eq!(resolve_stored_candidates("notepad.exe", &b), "notepad.exe");
        assert_eq!(
            resolve_stored_candidates("https://example.com", &b),
            "https://example.com"
        );
    }

    #[test]
    fn resolve_without_base_keeps_relative_value() {
        assert_eq!(
            resolve_stored_candidates("./soft/QQ.exe", &[]),
            "./soft/QQ.exe"
        );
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
    fn strip_quotes_handles_common_paste_shapes() {
        // VStart / 资源管理器「复制路径」常见形态
        assert_eq!(
            strip_wrapping_quotes("\"D:\\soft\\a b\\x.exe\""),
            "D:\\soft\\a b\\x.exe"
        );
        assert_eq!(strip_wrapping_quotes("  \"D:\\a.exe\"  "), "D:\\a.exe");
        assert_eq!(strip_wrapping_quotes("\"\"D:\\a.exe\"\""), "D:\\a.exe");
        assert_eq!(
            strip_wrapping_quotes("“D:\\中文\\a.exe”"),
            "D:\\中文\\a.exe"
        );
        // 残缺的单侧引号也去掉（Windows 文件名不允许引号）
        assert_eq!(strip_wrapping_quotes("D:\\a.exe\""), "D:\\a.exe");
        // 正常的相对值 / 带空格参数不要动
        assert_eq!(strip_wrapping_quotes("./soft/QQ.exe"), "./soft/QQ.exe");
        assert_eq!(
            strip_wrapping_quotes("C:\\Program Files\\a.exe"),
            "C:\\Program Files\\a.exe"
        );
        // 只有引号时不要返空串以外的奇怪结果
        assert_eq!(strip_wrapping_quotes("\"\""), "");
    }

    #[test]
    fn to_relative_with_bases_picks_first_matching_base() {
        let bases = vec!["D:\\VStart".to_string(), "D:\\App\\data".to_string()];
        assert_eq!(
            to_relative_with_bases("D:\\App\\data\\tools\\x.exe", &bases),
            Some("./tools/x.exe".to_string())
        );
        assert_eq!(
            to_relative_with_bases("C:\\Windows\\notepad.exe", &bases),
            None
        );
        assert_eq!(to_relative_with_bases("./tools/x.exe", &bases), None);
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

    #[test]
    fn expand_env_vars_handles_known_and_unknown() {
        let got = expand_env_vars("%SystemRoot%\\System32\\notepad.exe");
        assert!(!got.contains('%'), "应展开 SystemRoot：{got}");
        assert!(
            got.to_lowercase().ends_with("\\system32\\notepad.exe"),
            "{got}"
        );
        // 未知变量原样保留，别吞掉用户写的字面内容
        assert_eq!(
            expand_env_vars("%NO_SUCH_VAR_XX%\\a.exe"),
            "%NO_SUCH_VAR_XX%\\a.exe"
        );
        assert_eq!(expand_env_vars("100%\\a"), "100%\\a");
        assert_eq!(expand_env_vars("没有百分号"), "没有百分号");
        assert_eq!(expand_env_vars("%"), "%");
    }

    #[test]
    fn command_names_guess_extensions() {
        let names = command_file_names("calc");
        assert!(
            names.iter().any(|n| n == "calc.exe"),
            "应尝试 .exe：{names:?}"
        );
        assert!(
            names.iter().any(|n| n == "calc.msc"),
            "应尝试 .msc：{names:?}"
        );
        // 已带扩展名：只试它本身，不再猜
        assert_eq!(
            command_file_names("devmgmt.msc"),
            vec!["devmgmt.msc".to_string()]
        );
    }

    #[test]
    fn find_in_dirs_walks_dirs_then_extensions() {
        use std::fs;
        let root = std::env::temp_dir().join(format!("gstart-cmd-test-{}", std::process::id()));
        let dir_a = root.join("a");
        let dir_b = root.join("b");
        fs::create_dir_all(&dir_a).unwrap();
        fs::create_dir_all(&dir_b).unwrap();
        let exe = dir_a.join("tool.exe");
        let msc = dir_b.join("devmgmt.msc");
        fs::write(&exe, b"x").unwrap();
        fs::write(&msc, b"x").unwrap();

        let dirs = vec![dir_a, dir_b];
        // 无扩展名按 PATHEXT 猜到 .exe
        assert_eq!(find_in_dirs("tool", &dirs).as_deref(), Some(exe.as_path()));
        // 第二个目录里的 .msc 也能找到（目录顺序优先于扩展名顺序）
        assert_eq!(
            find_in_dirs("devmgmt", &dirs).as_deref(),
            Some(msc.as_path())
        );
        assert_eq!(
            find_in_dirs("devmgmt.msc", &dirs).as_deref(),
            Some(msc.as_path())
        );
        assert!(find_in_dirs("nope", &dirs).is_none());

        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn resolve_command_path_rejects_non_commands() {
        // 网址 / 内置项 / 空值不参与
        assert!(resolve_command_path("https://example.com").is_none());
        assert!(resolve_command_path("#ShutDown").is_none());
        assert!(resolve_command_path("!calc").is_none());
        assert!(resolve_command_path(">cmd /c dir").is_none());
        assert!(resolve_command_path("").is_none());
        assert!(resolve_command_path("   ").is_none());
        // 带分隔符的路径不做猜测：不存在就是 None，交回原流程报错
        assert!(resolve_command_path("D:\\definitely-missing\\x.exe").is_none());
        // 带引号的不存在路径同样不猜
        assert!(resolve_command_path("\"D:\\definitely-missing\\y.exe\"").is_none());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn resolve_command_path_finds_real_system_tools() {
        let notepad = resolve_command_path("notepad.exe").expect("notepad.exe 应在 System32");
        assert!(
            notepad.to_lowercase().ends_with("\\system32\\notepad.exe"),
            "{notepad}"
        );
        // 无扩展名：按 PATHEXT 补全
        let msconfig = resolve_command_path("msconfig").expect("msconfig 应能补全扩展名");
        assert!(
            msconfig.to_lowercase().ends_with("msconfig.exe"),
            "{msconfig}"
        );
        // 管理工具（.msc 在 System32）
        let msc = resolve_command_path("devmgmt.msc").expect("devmgmt.msc 应在 System32");
        assert!(msc.to_lowercase().ends_with("devmgmt.msc"), "{msc}");
        // 环境变量形式也要能展开
        let via_env =
            resolve_command_path("%SystemRoot%\\System32\\calc.exe").expect("展开后应存在");
        assert!(
            via_env.to_lowercase().ends_with("\\system32\\calc.exe"),
            "{via_env}"
        );
        // 不存在的命令名返回 None，不能瞎给一个路径
        assert!(resolve_command_path("no_such_tool_zz.exe").is_none());
    }

    #[test]
    fn explorer_select_args_quotes_path_with_spaces() {
        // 带空格路径必须整体加引号，否则 explorer 拆参数导致「点了没反应」
        assert_eq!(
            explorer_select_args(r"C:\Program Files\Chrome\chrome.exe"),
            r#"/select,"C:\Program Files\Chrome\chrome.exe""#
        );
        assert_eq!(explorer_select_args(r"D:\a.exe"), r#"/select,"D:\a.exe""#);
    }

    #[test]
    fn has_openable_entity_rejects_url_and_builtin() {
        assert!(!has_openable_entity(""));
        assert!(!has_openable_entity("   "));
        assert!(!has_openable_entity("https://example.com"));
        assert!(!has_openable_entity("#lock"));
        assert!(!has_openable_entity("!volume"));
        assert!(!has_openable_entity(">shutdown"));
        assert!(has_openable_entity(r"C:\Program Files\x.exe"));
        assert!(has_openable_entity(r".\soft\x.exe"));
    }

    /// 手动排查用：把一条条裸命令丢进来，看能不能还原成真实文件。
    /// `PROBE_COMMANDS="calc.exe,devmgmt.msc" cargo test probe_bare_commands -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn probe_bare_commands() {
        let list = std::env::var("PROBE_COMMANDS").unwrap_or_else(|_| {
            "calc.exe,notepad.exe,cmd.exe,mspaint.exe,taskmgr.exe,regedit.exe,control.exe,\
             mstsc.exe,msinfo32.exe,rundll32.exe,explorer.exe,devmgmt.msc,diskmgmt.msc,msconfig"
                .to_string()
        });
        for name in list.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()) {
            match resolve_command_path(name) {
                Some(p) => println!("OK    {name} -> {p}"),
                None => println!("MISS  {name}"),
            }
        }
    }
}
