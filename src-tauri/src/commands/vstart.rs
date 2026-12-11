//! 从「音速启动 VStart 5.x」导入分组与快捷方式。
//!
//! # 数据位置
//!
//! `<VStart 安装目录>/User50/`：
//! - `index.vsi`：明文 GBK 文本，每行 `分组名|#图标标签`
//! - `<分组名>.vst`：首行 `VStart50,日期,?,条目数`，第二行 `+` 开头（程序内部标记），
//!   之后每行是一条记录，字段以半角逗号分隔：
//!
//!   ```text
//!   名称,目标,图标标记,启动参数,工作目录,标志,序号,
//!   ```
//!
//!   除首行与 `+`/`>` 开头的标记行外，**每个字段都是编码后的 ASCII**，
//!   编码后的字符串只含 `[A-Za-z0-9]`，所以逗号切分是安全的——
//!   明文里的逗号（如 `*Explorer.exe /n,::{GUID}`）不会破坏字段边界。
//!
//! # 解码算法
//!
//! VB6 反编译 + 社区逆向得到，字符表 62 项且顺序特殊（`A-Z` + `0-9` + `a-z`）：
//!
//! ```text
//! 每 2 个字符 → 1 字节
//! p1 = 第 1 个字符在下表中的下标（提供低 6 位）
//! p2 = 第 2 个字符的下标（高位）
//! byte = ((p2 >> 3) * 62 + p1) ^ (p2 & 7)
//! ```
//!
//! 解密结果是 GBK 字节流（国语用户数据），必须按 936 代码页转 UTF-8。
//! 编码端用随机数引入了多解，所以同一名称可能有不同密文，但解码唯一。

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

const CHARSET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz";

/// 注册表里 VStart 记录自身安装位置的地方（VB 的 `SaveSetting` 存于此处）。
const REG_SUBKEY: &str = "Software\\VB and VBA Program Settings\\VStart5\\Main";

// ---------------------------------------------------------------- 解码

fn char_index(c: u8) -> Option<u32> {
    CHARSET.iter().position(|&x| x == c).map(|i| i as u32)
}

/// 把 GBK 字节流转成 Rust 字符串（走系统 936 代码页，无需额外 crate）。
fn gbk_to_string(bytes: &[u8]) -> String {
    use windows_sys::Win32::Globalization::MultiByteToWideChar;

    const CP_GBK: u32 = 936;
    if bytes.is_empty() {
        return String::new();
    }
    unsafe {
        let need = MultiByteToWideChar(
            CP_GBK,
            0,
            bytes.as_ptr(),
            bytes.len() as i32,
            std::ptr::null_mut(),
            0,
        );
        if need <= 0 {
            return String::from_utf8_lossy(bytes).into_owned();
        }
        let mut buf = vec![0u16; need as usize];
        let written = MultiByteToWideChar(
            CP_GBK,
            0,
            bytes.as_ptr(),
            bytes.len() as i32,
            buf.as_mut_ptr(),
            need,
        );
        if written <= 0 {
            return String::from_utf8_lossy(bytes).into_owned();
        }
        String::from_utf16_lossy(&buf[..written as usize])
    }
}

/// 解码一个字段。非法字符原样保留为 `?`，避免整条记录丢失。
fn decode_field(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len() / 2 + 1);
    let mut i = 0;
    while i + 1 < bytes.len() {
        match (char_index(bytes[i]), char_index(bytes[i + 1])) {
            (Some(p1), Some(p2)) => {
                let v = (((p2 >> 3) * 62 + p1) ^ (p2 & 7)) & 0xFF;
                out.push(v as u8);
            }
            _ => out.push(b'?'),
        }
        i += 2;
    }
    gbk_to_string(&out)
}

// ---------------------------------------------------------------- 文件读取

fn read_text_lines(path: &Path) -> Result<Vec<String>, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("读取 {} 失败：{e}", path.display()))?;
    let text = gbk_to_string(&bytes);
    Ok(text
        .split('\n')
        .map(|l| l.trim_end_matches('\r').to_string())
        .collect())
}

/// 分组索引：`名称|#图标标签`（标签如 `Laptop`/`Orange`，对应 VStart 自带图标集）。
fn parse_index(user_dir: &Path) -> Vec<(String, String)> {
    let path = user_dir.join("index.vsi");
    let Ok(lines) = read_text_lines(&path) else {
        return Vec::new();
    };
    lines
        .iter()
        .filter(|l| !l.trim().is_empty())
        .filter_map(|line| {
            let (name, tag) = match line.split_once("|#") {
                Some((n, t)) => (n, t),
                None => (line.as_str(), ""),
            };
            let name = name.trim();
            if name.is_empty() {
                None
            } else {
                Some((name.to_string(), tag.trim().to_string()))
            }
        })
        .collect()
}

/// 一条原始记录（尚未解析路径变量）。
#[derive(Debug, Clone, Default)]
struct RawEntry {
    name: String,
    target: String,
    icon_hint: String,
    args: String,
    work_dir: String,
}

fn parse_vst(path: &Path) -> Vec<RawEntry> {
    let Ok(lines) = read_text_lines(path) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (idx, line) in lines.iter().enumerate() {
        if idx < 2 {
            continue; // 表头 + `+` 密钥行
        }
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        // `+` 是内部标记行；`>3` 这类短标记行同样跳过
        if line.starts_with('+') || (line.starts_with('>') && line.len() <= 4) {
            continue;
        }
        let parts: Vec<&str> = line.split(',').collect();
        if parts.len() < 2 {
            continue;
        }
        let field = |i: usize| parts.get(i).map(|s| s.trim()).unwrap_or("");
        let entry = RawEntry {
            name: decode_field(field(0)),
            target: decode_field(field(1)),
            icon_hint: decode_field(field(2)),
            args: decode_field(field(3)),
            work_dir: decode_field(field(4)),
        };
        if entry.name.is_empty() && entry.target.is_empty() {
            continue;
        }
        out.push(entry);
    }
    out
}

// ---------------------------------------------------------------- 路径变量还原

/// VStart 的路径变量。让调用方传入根目录，是因为 `VS:`/`VU:` 的实际指向依赖
/// 当年那台机器的布局（本机数据已失效），只能由用户确认。
pub struct ResolveCtx {
    pub install_dir: PathBuf,
    pub vs_root: String,
    pub vu_root: String,
}

pub fn default_system_root() -> String {
    std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string())
}

pub fn default_user_root() -> String {
    std::env::var("USERPROFILE").unwrap_or_default()
}

/// 已知的用户目录变量。
fn expand_known_var(raw: &str) -> Option<String> {
    let home = std::env::var("USERPROFILE").unwrap_or_default();
    let lower = raw.to_lowercase();
    let mappings: [(&str, String); 6] = [
        ("%mydocument%", format!("{home}\\Documents")),
        ("%mydocuments%", format!("{home}\\Documents")),
        ("%favorites%", format!("{home}\\Favorites")),
        ("%desktop%", format!("{home}\\Desktop")),
        ("%mymusic%", format!("{home}\\Music")),
        ("%mypictures%", format!("{home}\\Pictures")),
    ];
    for (key, val) in mappings {
        if lower.starts_with(key) {
            return Some(format!("{val}{}", &raw[key.len()..]));
        }
    }
    None
}

/// 把 VStart 的原始目标还原成真实路径 / URL。
///
/// 返回值第二项是"从目标里拆出来的附加参数"——`*Explorer.exe /n,::{GUID}`
/// 这种把命令和参数写在同一字段的情况需要拆开，否则 ShellExecute 找不到目标。
fn resolve_target(raw: &str, ctx: &ResolveCtx) -> (String, Option<String>, Option<String>) {
    let raw = raw.trim();
    if raw.is_empty() {
        return (String::new(), None, Some("目标为空".into()));
    }

    // `*` 前缀：整段是命令行，不是文件路径
    if let Some(rest) = raw.strip_prefix('*') {
        let (exe, args) = match rest.split_once(' ') {
            Some((e, a)) => (e, a.trim()),
            None => (rest, ""),
        };
        let resolved = resolve_plain(exe, ctx);
        let args = if args.is_empty() {
            None
        } else {
            Some(args.to_string())
        };
        return (resolved, args, None);
    }

    // `#` / `!` / `>` 三种前缀都是 VStart 自己的内部项，不是可执行目标：
    //   #MonitorOff、#ShutDown …… 系统动作
    //   !EasyPanel、!万年历 …… 内置插件
    //   >1+、>1- …… 音量调节
    if raw.starts_with('#') || raw.starts_with('!') || raw.starts_with('>') {
        return (
            raw.to_string(),
            None,
            Some("音速启动内置项（系统动作/插件），暂不支持".into()),
        );
    }

    (resolve_plain(raw, ctx), None, None)
}

fn resolve_plain(raw: &str, ctx: &ResolveCtx) -> String {
    let raw = raw.trim();

    if let Some(rest) = raw.strip_prefix("/APP/") {
        return join_win(&ctx.install_dir.to_string_lossy(), rest);
    }
    if let Some(rest) = raw.strip_prefix("VS:") {
        return join_win(&ctx.vs_root, rest);
    }
    if let Some(rest) = raw.strip_prefix("VU:") {
        return join_win(&ctx.vu_root, rest);
    }
    if raw.starts_with('%') {
        if let Some(p) = expand_known_var(raw) {
            return p;
        }
    }
    raw.to_string()
}

/// 拼接并规整分隔符：VStart 的数据里 `/APP/\soft\x.exe` 混用了正反斜杠。
fn join_win(root: &str, rest: &str) -> String {
    let rest = rest.replace('/', "\\");
    let rest = rest.trim_start_matches('\\');
    if rest.is_empty() {
        return root.trim_end_matches('\\').to_string();
    }
    format!("{}\\{rest}", root.trim_end_matches('\\'))
}

/// 判断条目类型。优先看实际文件，文件不存在时退化为按扩展名判断。
fn classify(target: &str, icon_hint: &str) -> &'static str {
    let lower = target.to_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("ftp://")
    {
        return "url";
    }
    if icon_hint == "#url" {
        return "url";
    }
    if target.starts_with('#') || target.starts_with('!') || target.starts_with('>') {
        return "unsupported";
    }

    let path = Path::new(target);
    if path.is_dir() {
        return "folder";
    }
    if path.is_file() {
        let ext = path
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        return match ext.as_str() {
            "exe" | "com" | "bat" | "cmd" | "msc" => "application",
            _ => "file",
        };
    }

    // 目标不存在：按扩展名猜测，便于导入后仍能显示为正确图标类别
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "" => "folder",
        "exe" | "com" | "bat" | "cmd" | "msc" | "url" => "application",
        _ => "file",
    }
}

// ---------------------------------------------------------------- 预览

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewEntry {
    pub name: String,
    pub target: String,
    pub raw_target: String,
    pub args: Option<String>,
    pub work_dir: Option<String>,
    pub kind: String,
    pub exists: bool,
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewGroup {
    pub name: String,
    pub icon_tag: String,
    pub entries: Vec<PreviewEntry>,
    pub usable: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub install_dir: String,
    pub user_dir: String,
    pub groups: Vec<PreviewGroup>,
    pub total: usize,
    pub usable: usize,
    pub vs_root: String,
    pub vu_root: String,
}

/// 裸程序名（`Explorer.exe`、`rundll32.exe`）：VStart 的 `*Explorer.exe /n,::{GUID}`
/// 这类系统项就是这么写的，没有目录。它们由 ShellExecute 按系统路径解析，
/// 不能拿 `Path::exists` 判断，否则"我的电脑""回收站"会被误判成失效。
///
/// 但只认真正的可执行文件后缀——`!EasyPanel`、`>1+` 同样"没有目录"，
/// 却是 VStart 的内部插件/命令，放过去会变成一堆点了没反应的条目。
fn is_system_program(target: &str) -> bool {
    let bare = !target.is_empty()
        && !target.contains('\\')
        && !target.contains('/')
        && !target.contains(':');
    if !bare {
        return false;
    }
    let lower = target.to_lowercase();
    [".exe", ".com", ".bat", ".cmd"]
        .iter()
        .any(|ext| lower.ends_with(ext))
}

fn build_entry(raw: &RawEntry, ctx: &ResolveCtx) -> PreviewEntry {
    let (target, extra_args, problem) = resolve_target(&raw.target, ctx);

    // 条目自己显式填了参数就用它，否则用从命令行里拆出来的
    let args = if raw.args.trim().is_empty() {
        extra_args
    } else {
        Some(raw.args.clone())
    };

    let kind = classify(&target, &raw.icon_hint);
    let exists = match kind {
        "url" => true, // 网址无法预检，一律视为可用
        "unsupported" => false,
        _ if is_system_program(&target) => true,
        _ => Path::new(&target).exists(),
    };

    let problem = problem.or_else(|| {
        if kind == "unsupported" {
            Some("音速启动内置项，暂不支持".to_string())
        } else if !exists {
            Some("目标不存在（可能是旧机器路径）".to_string())
        } else {
            None
        }
    });

    PreviewEntry {
        name: raw.name.clone(),
        target,
        raw_target: raw.target.clone(),
        args,
        work_dir: if raw.work_dir.trim().is_empty() {
            None
        } else {
            Some(raw.work_dir.clone())
        },
        kind: kind.to_string(),
        exists,
        problem,
    }
}

fn build_preview(user_dir: &Path, ctx: &ResolveCtx) -> Preview {
    let index = parse_index(user_dir);
    let mut groups: Vec<PreviewGroup> = Vec::new();

    for (name, tag) in &index {
        let vst = user_dir.join(format!("{name}.vst"));
        let raw_entries = parse_vst(&vst);
        let entries: Vec<PreviewEntry> = raw_entries.iter().map(|e| build_entry(e, ctx)).collect();
        let usable = entries.iter().filter(|e| e.problem.is_none()).count();
        groups.push(PreviewGroup {
            name: name.clone(),
            icon_tag: tag.clone(),
            entries,
            usable,
        });
    }

    // index.vsi 缺失时，退化为"目录里有哪些 .vst"
    if groups.is_empty() {
        if let Ok(dir) = std::fs::read_dir(user_dir) {
            for entry in dir.flatten() {
                let path = entry.path();
                if path.extension().and_then(|e| e.to_str()) != Some("vst") {
                    continue;
                }
                let name = path
                    .file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_default();
                let entries: Vec<PreviewEntry> = parse_vst(&path)
                    .iter()
                    .map(|e| build_entry(e, ctx))
                    .collect();
                let usable = entries.iter().filter(|e| e.problem.is_none()).count();
                groups.push(PreviewGroup {
                    name,
                    icon_tag: String::new(),
                    entries,
                    usable,
                });
            }
        }
    }

    let total: usize = groups.iter().map(|g| g.entries.len()).sum();
    let usable: usize = groups.iter().map(|g| g.usable).sum();

    Preview {
        install_dir: ctx.install_dir.to_string_lossy().to_string(),
        user_dir: user_dir.to_string_lossy().to_string(),
        groups,
        total,
        usable,
        vs_root: ctx.vs_root.clone(),
        vu_root: ctx.vu_root.clone(),
    }
}

// ---------------------------------------------------------------- 探测安装位置

fn read_reg_install_path() -> Option<PathBuf> {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    let sub = wide(REG_SUBKEY);
    let value = wide("Path");
    let mut buf = [0u16; 1024];
    let mut size = std::mem::size_of_val(&buf) as u32;

    let rc = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            sub.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            buf.as_mut_ptr() as *mut _,
            &mut size,
        )
    };
    if rc != 0 {
        return None;
    }
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    let s = String::from_utf16_lossy(&buf[..len]);
    if s.trim().is_empty() {
        None
    } else {
        Some(PathBuf::from(s.trim()))
    }
}

/// 常见安装位置兜底（用户没在注册表里留记录时）。
fn candidate_installs() -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut push = |p: PathBuf| {
        if p.join("User50").is_dir() && !out.contains(&p) {
            out.push(p);
        }
    };
    for drive in ["C:", "D:", "E:", "F:"] {
        push(PathBuf::from(format!("{drive}\\VStart")));
        push(PathBuf::from(format!("{drive}\\Program Files\\VStart")));
        push(PathBuf::from(format!("{drive}\\Program Files (x86)\\VStart")));
    }
    out
}

/// 探测 VStart 安装目录；返回含 `User50` 的目录。
#[tauri::command]
pub fn detect_vstart() -> Result<Option<String>, String> {
    if let Some(dir) = read_reg_install_path() {
        if dir.join("User50").is_dir() {
            return Ok(Some(dir.to_string_lossy().to_string()));
        }
        // 注册表指向的目录不存在时，继续按常见位置找
    }
    Ok(candidate_installs()
        .first()
        .map(|p| p.to_string_lossy().to_string()))
}

/// 解析并预览，不写库。前端据此展示"哪些能用、哪些是失效路径"。
#[tauri::command]
pub fn preview_vstart(
    install_dir: String,
    vs_root: Option<String>,
    vu_root: Option<String>,
) -> Result<Preview, String> {
    let install = PathBuf::from(&install_dir);
    let user_dir = install.join("User50");
    if !user_dir.is_dir() {
        return Err(format!(
            "在 {} 下没找到 User50 目录，确认这是音速启动的安装目录",
            install.display()
        ));
    }
    let ctx = ResolveCtx {
        install_dir: install,
        vs_root: vs_root.unwrap_or_else(default_system_root),
        vu_root: vu_root.unwrap_or_else(default_user_root),
    };
    Ok(build_preview(&user_dir, &ctx))
}

// ---------------------------------------------------------------- 导入

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportOptions {
    pub install_dir: String,
    #[serde(default)]
    pub vs_root: Option<String>,
    #[serde(default)]
    pub vu_root: Option<String>,
    /// 只导入这些分组；为空表示全部
    #[serde(default)]
    pub groups: Option<Vec<String>>,
    /// 跳过目标不存在的条目（网址与内置项不受影响）
    #[serde(default)]
    pub skip_missing: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub groups_created: usize,
    pub groups_merged: usize,
    pub shortcuts_created: usize,
    pub skipped_missing: usize,
    pub skipped_unsupported: usize,
    pub messages: Vec<String>,
}

/// 一次导入的计划：待写入的分组/快捷方式，加上各类跳过计数。
pub struct ImportPlan {
    pub groups: Vec<crate::models::group::Group>,
    pub shortcuts: Vec<crate::models::shortcut::Shortcut>,
    pub groups_merged: usize,
    pub skipped_missing: usize,
    pub skipped_unsupported: usize,
}

/// 把预览结果转成待写入的记录（纯函数，不碰数据库，便于直接验证）。
///
/// 两个刻意的设计：
/// - 同名分组已存在时**复用其 id 追加**，而不是再建一个——用户往往会重复点导入；
/// - 整组都是网址时把 `group_type` 也设成 `url`，图标与交互才和手动建的分组一致。
pub fn build_plan(
    preview: &Preview,
    selected: Option<&std::collections::HashSet<String>>,
    skip_missing: bool,
    existing: &std::collections::HashMap<String, String>,
    next_order_start: i32,
    stamp: i64,
) -> ImportPlan {
    use crate::models::group::Group;
    use crate::models::shortcut::Shortcut;

    let mut groups: Vec<Group> = Vec::new();
    let mut shortcuts: Vec<Shortcut> = Vec::new();
    let mut groups_merged = 0usize;
    let mut skipped_missing = 0usize;
    let mut skipped_unsupported = 0usize;

    let mut group_id_by_name = existing.clone();
    let mut next_order = next_order_start;

    for group in &preview.groups {
        if let Some(sel) = selected {
            if !sel.contains(&group.name) {
                continue;
            }
        }
        if group.entries.is_empty() {
            continue;
        }

        let (group_id, is_new) = match group_id_by_name.get(&group.name) {
            Some(id) => (id.clone(), false),
            None => {
                let id = format!("grp-vstart-{stamp}-{}", groups.len());
                let all_urls = group.entries.iter().all(|e| e.kind == "url");
                groups.push(Group {
                    id: id.clone(),
                    name: group.name.clone(),
                    group_type: if all_urls {
                        "url".to_string()
                    } else {
                        "application".to_string()
                    },
                    icon: None,
                    sort_order: next_order,
                    is_expanded: true,
                    is_locked: false,
                    password: None,
                    bg_color: None,
                    created_at: stamp,
                });
                next_order += 1;
                group_id_by_name.insert(group.name.clone(), id.clone());
                (id, true)
            }
        };
        if !is_new {
            groups_merged += 1;
        }

        // 排序接在已排好的条目之后，组内保持 VStart 原有顺序
        let base_order = shortcuts.len() as i32;
        for (i, entry) in group.entries.iter().enumerate() {
            if entry.kind == "unsupported" {
                skipped_unsupported += 1;
                continue;
            }
            if skip_missing && !entry.exists {
                skipped_missing += 1;
                continue;
            }

            shortcuts.push(Shortcut {
                id: format!("sc-vstart-{stamp}-{}", shortcuts.len()),
                name: if entry.name.trim().is_empty() {
                    entry.target.clone()
                } else {
                    entry.name.clone()
                },
                target: entry.target.clone(),
                icon_path: None,
                icon_cache: None,
                args: entry.args.clone(),
                work_dir: entry.work_dir.clone(),
                run_type: "normal".to_string(),
                shortcut_type: entry.kind.clone(),
                group_id: group_id.clone(),
                sort_order: base_order + i as i32,
                use_count: 0,
                last_used: None,
                created_at: stamp,
                hotkey: None,
                // 失效路径写进备注：以后在列表里能看出它是"带过来的旧条目"
                note: if entry.exists {
                    None
                } else {
                    Some(format!("来自音速启动，原路径：{}", entry.raw_target))
                },
                login_mode: None,
                login_user: None,
                login_password: None,
                has_password: None,
            });
        }
    }

    ImportPlan {
        groups,
        shortcuts,
        groups_merged,
        skipped_missing,
        skipped_unsupported,
    }
}

/// 把预览结果写进数据库。
#[tauri::command]
pub fn import_vstart(
    app: tauri::AppHandle,
    options: ImportOptions,
) -> Result<ImportReport, String> {
    use crate::models::group::Group;
    use tauri::Manager;

    let preview = preview_vstart(
        options.install_dir.clone(),
        options.vs_root.clone(),
        options.vu_root.clone(),
    )?;

    let state = app.state::<crate::AppState>();
    let stamp = chrono::Utc::now().timestamp();

    let existing_groups: Vec<Group> = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        db.get_all_groups().map_err(|e| e.to_string())?
    };
    let group_id_by_name: std::collections::HashMap<String, String> = existing_groups
        .iter()
        .map(|g| (g.name.clone(), g.id.clone()))
        .collect();
    let next_order = existing_groups
        .iter()
        .map(|g| g.sort_order)
        .max()
        .unwrap_or(-1)
        + 1;

    let selected = options
        .groups
        .as_ref()
        .map(|v| v.iter().cloned().collect::<std::collections::HashSet<String>>());

    let plan = build_plan(
        &preview,
        selected.as_ref(),
        options.skip_missing,
        &group_id_by_name,
        next_order,
        stamp,
    );

    let mut messages = Vec::new();
    if plan.shortcuts.is_empty() {
        messages.push("没有可导入的条目".to_string());
        return Ok(ImportReport {
            groups_created: 0,
            groups_merged: plan.groups_merged,
            shortcuts_created: 0,
            skipped_missing: plan.skipped_missing,
            skipped_unsupported: plan.skipped_unsupported,
            messages,
        });
    }

    {
        let mut db = state.db.lock().map_err(|e| e.to_string())?;
        db.insert_import_batch(&plan.groups, &plan.shortcuts)
            .map_err(|e| format!("写入数据库失败：{e}"))?;
    }

    if plan.skipped_missing > 0 {
        messages.push(format!("{} 条目标不存在已跳过", plan.skipped_missing));
    }
    if plan.skipped_unsupported > 0 {
        messages.push(format!(
            "{} 条为音速启动内置项（如关闭显示器），GStart 无对应功能已跳过",
            plan.skipped_unsupported
        ));
    }

    Ok(ImportReport {
        groups_created: plan.groups.len(),
        groups_merged: plan.groups_merged,
        shortcuts_created: plan.shortcuts.len(),
        skipped_missing: plan.skipped_missing,
        skipped_unsupported: plan.skipped_unsupported,
        messages,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    /// 逆向得到的编码器（仅测试用）：把明文字节编成 2 字符。
    fn encode(bytes: &[u8]) -> String {
        let mut out = String::new();
        for &byte in bytes {
            // 遍历所有 (p1,p2) 組合找到能还原出该字节的一对
            let mut found = None;
            'outer: for p1 in 0..62u32 {
                for p2 in 0..62u32 {
                    if (((p2 >> 3) * 62 + p1) ^ (p2 & 7)) & 0xFF == byte as u32 {
                        found = Some((p1, p2));
                        break 'outer;
                    }
                }
            }
            let (p1, p2) = found.expect("每个字节都应可编码");
            out.push(CHARSET[p1 as usize] as char);
            out.push(CHARSET[p2 as usize] as char);
        }
        out
    }

    #[test]
    fn decodes_ascii_text() {
        let enc = encode(b"http://www.163.com");
        assert_eq!(decode_field(&enc), "http://www.163.com");
    }

    #[test]
    fn decodes_gbk_chinese() {
        // "网址" 的 GBK 编码
        let enc = encode(&[0xCD, 0xF8, 0xD6, 0xB7]);
        let text = decode_field(&enc);
        assert_eq!(text, "网址");
    }

    #[test]
    fn roundtrip_restores_original_bytes() {
        let raw = b"C:\\Windows\\notepad.exe";
        assert_eq!(decode_field(&encode(raw)), String::from_utf8_lossy(raw));
    }

    #[test]
    fn odd_length_input_does_not_panic() {
        // 真实数据里出现过奇数长度，解码应容忍而不是 panic
        assert!(!decode_field("abc").is_empty());
    }

    #[test]
    fn unknown_characters_become_placeholder() {
        assert_eq!(decode_field("!!"), "?");
    }

    #[test]
    fn app_prefix_maps_to_install_dir() {
        let ctx = ResolveCtx {
            install_dir: PathBuf::from("D:\\VStart"),
            vs_root: "C:".into(),
            vu_root: "C:\\Users\\me".into(),
        };
        // 数据里 /APP/ 后面的分隔符是反斜杠，且可能混用正斜杠
        assert_eq!(
            resolve_plain("/APP/\\soft\\a.exe", &ctx),
            "D:\\VStart\\soft\\a.exe"
        );
        assert_eq!(
            resolve_plain("/APP//soft/a.exe", &ctx),
            "D:\\VStart\\soft\\a.exe"
        );
    }

    #[test]
    fn vs_and_vu_prefixes_use_configured_roots() {
        let ctx = ResolveCtx {
            install_dir: PathBuf::from("D:\\VStart"),
            vs_root: "C:".into(),
            vu_root: "C:\\Users\\me".into(),
        };
        assert_eq!(resolve_plain("VS:\\Program Files\\a.exe", &ctx), "C:\\Program Files\\a.exe");
        assert_eq!(resolve_plain("VU:\\a.exe", &ctx), "C:\\Users\\me\\a.exe");
    }

    #[test]
    fn starred_command_splits_exe_and_args() {
        let ctx = ResolveCtx {
            install_dir: PathBuf::from("D:\\VStart"),
            vs_root: "C:".into(),
            vu_root: "C:\\Users\\me".into(),
        };
        let (target, args, problem) = resolve_target(
            "*Explorer.exe /n,::{20D04FE0-3AEA-1069-A2D8-08002B30309D}",
            &ctx,
        );
        assert_eq!(target, "Explorer.exe");
        assert_eq!(args.as_deref(), Some("/n,::{20D04FE0-3AEA-1069-A2D8-08002B30309D}"));
        assert!(problem.is_none());
    }

    #[test]
    fn builtin_hash_entries_are_marked_unsupported() {
        let ctx = ResolveCtx {
            install_dir: PathBuf::from("D:\\VStart"),
            vs_root: "C:".into(),
            vu_root: String::new(),
        };
        let (_, _, problem) = resolve_target("#MonitorOff", &ctx);
        assert!(problem.is_some());
        assert_eq!(classify("#MonitorOff", ""), "unsupported");
    }

    #[test]
    fn classify_detects_url_by_hint() {
        assert_eq!(classify("products.3lsoft.com", "#url"), "url");
        assert_eq!(classify("https://a.com", ""), "url");
    }

    #[test]
    fn internal_plugins_and_commands_are_unsupported() {
        // 真实数据里的四种内部项，都不该被当成可启动目标
        for raw in ["#MonitorOff", "#ShutDown", "!EasyPanel", "!万年历", ">1+", ">1-"] {
            let ctx = ResolveCtx {
                install_dir: PathBuf::from("D:\\VStart"),
                vs_root: "C:".into(),
                vu_root: String::new(),
            };
            let (_, _, problem) = resolve_target(raw, &ctx);
            assert!(problem.is_some(), "{raw} 应标记为不支持");
            assert_eq!(classify(raw, ""), "unsupported", "{raw} 类型应为 unsupported");
        }
    }

    #[test]
    fn bare_program_only_counts_when_executable() {
        // 我的电脑 / 回收站：ShellExecute 能解析的系统程序
        assert!(is_system_program("Explorer.exe"));
        assert!(is_system_program("rundll32.exe"));
        // 内部插件名同样"没有目录"，但不是可执行文件
        assert!(!is_system_program("!EasyPanel"));
        assert!(!is_system_program(">1+"));
        assert!(!is_system_program("C:\\a.exe"));
    }

    fn entry(name: &str, target: &str, kind: &str, exists: bool) -> PreviewEntry {
        PreviewEntry {
            name: name.into(),
            target: target.into(),
            raw_target: target.into(),
            args: None,
            work_dir: None,
            kind: kind.into(),
            exists,
            problem: if exists { None } else { Some("x".into()) },
        }
    }

    fn sample_preview() -> Preview {
        Preview {
            install_dir: "D:\\VStart".into(),
            user_dir: "D:\\VStart\\User50".into(),
            groups: vec![
                PreviewGroup {
                    name: "我的程序".into(),
                    icon_tag: "Laptop".into(),
                    entries: vec![
                        entry("记事本", "C:\\Windows\\notepad.exe", "application", true),
                        entry("回收站", "Explorer.exe", "application", true),
                        entry("关闭显示器", "#MonitorOff", "unsupported", false),
                        entry("旧的失效项", "D:\\gone.exe", "application", false),
                    ],
                    usable: 2,
                },
                PreviewGroup {
                    name: "网址".into(),
                    icon_tag: "Home".into(),
                    entries: vec![
                        entry("A", "https://a.com", "url", true),
                        entry("B", "https://b.com", "url", true),
                    ],
                    usable: 2,
                },
            ],
            total: 6,
            usable: 4,
            vs_root: "C:".into(),
            vu_root: "C:\\Users\\me".into(),
        }
    }

    #[test]
    fn plan_skips_internal_and_missing_when_asked() {
        let preview = sample_preview();
        let empty = std::collections::HashMap::new();
        let plan = build_plan(&preview, None, true, &empty, 0, 1000);

        // 4 条可用（2 程序 + 2 网址），内置项与失效项各跳过 1
        assert_eq!(plan.shortcuts.len(), 4);
        assert_eq!(plan.skipped_unsupported, 1);
        assert_eq!(plan.skipped_missing, 1);
        assert_eq!(plan.groups.len(), 2);
    }

    #[test]
    fn plan_keeps_missing_entries_when_not_skipping() {
        let preview = sample_preview();
        let empty = std::collections::HashMap::new();
        let plan = build_plan(&preview, None, false, &empty, 0, 1000);

        assert_eq!(plan.shortcuts.len(), 5); // 内置项仍被跳过，失效项保留
        assert_eq!(plan.skipped_missing, 0);
        let missing = plan
            .shortcuts
            .iter()
            .find(|s| s.name == "旧的失效项")
            .expect("应保留失效项");
        assert!(
            missing.note.as_deref().unwrap_or("").contains("音速启动"),
            "失效项应留下来源备注"
        );
    }

    #[test]
    fn plan_marks_url_only_group_as_url_type() {
        let preview = sample_preview();
        let empty = std::collections::HashMap::new();
        let plan = build_plan(&preview, None, true, &empty, 0, 1000);

        let url_group = plan.groups.iter().find(|g| g.name == "网址").unwrap();
        assert_eq!(url_group.group_type, "url");
        let app_group = plan.groups.iter().find(|g| g.name == "我的程序").unwrap();
        assert_eq!(app_group.group_type, "application");
    }

    #[test]
    fn plan_merges_into_existing_group_of_same_name() {
        let preview = sample_preview();
        let mut existing = std::collections::HashMap::new();
        existing.insert("网址".to_string(), "grp-existing".to_string());

        let plan = build_plan(&preview, None, true, &existing, 5, 1000);

        // 只新建「我的程序」一个分组，网址并入已有的
        assert_eq!(plan.groups.len(), 1);
        assert_eq!(plan.groups_merged, 1);
        let urls: Vec<_> = plan
            .shortcuts
            .iter()
            .filter(|s| s.group_id == "grp-existing")
            .collect();
        assert_eq!(urls.len(), 2, "网址应写进已存在的分组");
    }

    #[test]
    fn plan_respects_group_selection() {
        let preview = sample_preview();
        let empty = std::collections::HashMap::new();
        let sel: std::collections::HashSet<String> =
            ["网址".to_string()].into_iter().collect();
        let plan = build_plan(&preview, Some(&sel), true, &empty, 0, 1000);

        assert_eq!(plan.groups.len(), 1);
        assert_eq!(plan.groups[0].name, "网址");
        assert_eq!(plan.shortcuts.len(), 2);
    }

    #[test]
    fn plan_generates_unique_ids_and_increasing_sort_order() {
        let preview = sample_preview();
        let empty = std::collections::HashMap::new();
        let plan = build_plan(&preview, None, true, &empty, 7, 1000);

        let mut ids: Vec<&str> = plan.shortcuts.iter().map(|s| s.id.as_str()).collect();
        let total = ids.len();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), total, "id 必须唯一");

        // 分组排序接着传入的起始值
        assert_eq!(plan.groups[0].sort_order, 7);
        assert_eq!(plan.groups[1].sort_order, 8);
    }

    /// 真实数据的端到端：解析 → 造计划 → 写内存库，验证最终落库结果。
    #[test]
    #[ignore]
    fn imports_real_vstart_into_memory_db() {
        let dir = PathBuf::from(r"D:\Program Files (x86)\VStart");
        if !dir.join("User50").is_dir() {
            println!("跳过：本机没有音速启动");
            return;
        }
        let ctx = ResolveCtx {
            install_dir: dir.clone(),
            vs_root: default_system_root(),
            vu_root: default_user_root(),
        };
        let preview = build_preview(&dir.join("User50"), &ctx);
        let empty = std::collections::HashMap::new();
        let plan = build_plan(&preview, None, true, &empty, 0, 1000);

        let mut db = crate::db::Database::open_memory().expect("内存库");
        db.insert_import_batch(&plan.groups, &plan.shortcuts).expect("批量写入");

        let groups = db.get_all_groups().unwrap();
        let total_shortcuts: usize = groups
            .iter()
            .map(|g| db.get_shortcuts_by_group(&g.id).unwrap().len())
            .sum();

        println!(
            "落库：{} 个分组 / {} 条快捷方式（跳过失效 {}、内置 {}）",
            groups.len(),
            total_shortcuts,
            plan.skipped_missing,
            plan.skipped_unsupported
        );
        for g in &groups {
            let n = db.get_shortcuts_by_group(&g.id).unwrap().len();
            println!("  [{}] {} 条", g.name, n);
        }

        assert_eq!(groups.len(), plan.groups.len());
        assert_eq!(total_shortcuts, plan.shortcuts.len());
        assert!(plan.shortcuts.len() > 100, "真实数据应导入上百条");
    }

    #[test]
    fn index_lines_parse_name_and_icon_tag() {
        // 直接用真实 index.vsi 的格式
        let line = "我的程序|#Laptop";
        let (name, tag) = line.split_once("|#").unwrap();
        assert_eq!(name, "我的程序");
        assert_eq!(tag, "Laptop");
    }

    /// 只有本机装过音速启动才有意义，默认忽略；装了就 `cargo test -- --ignored` 跑。
    /// 作用：确认真实数据的解析结果和预期一致（字段切分、GBK、路径变量）。
    #[test]
    #[ignore]
    fn previews_real_vstart_install() {
        let dir = PathBuf::from(r"D:\Program Files (x86)\VStart");
        if !dir.join("User50").is_dir() {
            println!("跳过：本机没有音速启动");
            return;
        }
        let ctx = ResolveCtx {
            install_dir: dir.clone(),
            vs_root: default_system_root(),
            vu_root: default_user_root(),
        };
        let preview = build_preview(&dir.join("User50"), &ctx);

        println!(
            "分组 {} 个，条目 {} 条，可用 {} 条",
            preview.groups.len(),
            preview.total,
            preview.usable
        );
        for g in &preview.groups {
            println!("  [{}] 可用 {}/{}", g.name, g.usable, g.entries.len());
            for e in g.entries.iter().take(3) {
                println!(
                    "    name={:?} kind={} exists={} target={}",
                    e.name, e.kind, e.exists, e.target
                );
            }
        }

        assert!(preview.total > 100, "真实数据应有上百条");
        assert!(preview.groups.len() >= 5, "应有至少 5 个分组");
        // 名称必须解出中文，否则说明编码/GBK 环节出错
        let has_chinese = preview
            .groups
            .iter()
            .flat_map(|g| g.entries.iter())
            .any(|e| e.name.chars().any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c)));
        assert!(has_chinese, "应解析出中文名称");
    }
}
