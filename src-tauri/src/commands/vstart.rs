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
pub(crate) fn gbk_to_string(bytes: &[u8]) -> String {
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

/// `.vst` 里的一个二级分组：`+` 开头的行是它的标题，
/// 标题之后、下一个 `+` 之前的条目都属于它。
#[derive(Debug, Clone, Default)]
struct RawSection {
    title: String,
    entries: Vec<RawEntry>,
}

/// 解析二级分组标题行。
///
/// 标题同样用那套私有编码，只是**前面多了一个 `+`**——这个 `+` 不参与配对，
/// 直接当成脏字符带上会让后续所有字符错位一个，解出来就是乱码
/// （最初就是这么把标题误判成二进制垃圾、进而丢掉整个层级信息的）。
fn parse_section_title(line: &str) -> String {
    decode_field(line.trim_start_matches('+'))
        .trim()
        .to_string()
}

fn parse_vst(path: &Path) -> Vec<RawSection> {
    let Ok(lines) = read_text_lines(path) else {
        return Vec::new();
    };
    let mut out: Vec<RawSection> = Vec::new();
    for (idx, line) in lines.iter().enumerate() {
        if idx == 0 {
            continue; // `VStart50,日期,二级分组数,条目数`
        }
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        // `+` 开头是二级分组标题——不是要跳过的标记，而是结构本身
        if line.starts_with('+') {
            out.push(RawSection {
                title: parse_section_title(line),
                entries: Vec::new(),
            });
            continue;
        }
        // `>3` 这类短标记行仍然跳过
        if line.starts_with('>') && line.len() <= 4 {
            continue;
        }
        let parts: Vec<&str> = line.split(',').collect();
        if parts.len() < 2 {
            continue;
        }
        let field = |i: usize| parts.get(i).map(|s| s.trim()).unwrap_or("");
        let entry = RawEntry {
            name: decode_field(field(0)),
            // 音速启动导出的目标常带一对引号，原样入库会让 ShellExecute 当成文件名的一部分
            target: crate::paths::strip_wrapping_quotes(&decode_field(field(1))),
            icon_hint: decode_field(field(2)),
            args: decode_field(field(3)),
            work_dir: crate::paths::strip_wrapping_quotes(&decode_field(field(4))),
        };
        if entry.name.is_empty() && entry.target.is_empty() {
            continue;
        }
        // 首个 `+` 之前的条目（老版本数据没有标题行）归到一个无名分组
        if out.is_empty() {
            out.push(RawSection::default());
        }
        if let Some(last) = out.last_mut() {
            last.entries.push(entry);
        }
    }
    // 空标题、空内容的分组没有导入价值
    out.retain(|s| !s.entries.is_empty());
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

/// 系统盘。仅作为 VS: 无法从安装目录推断时的兜底，不再作为 VS: 的首选默认值。
pub fn default_system_root() -> String {
    std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string())
}

/// 取路径的盘符前缀：`D:\Program Files (x86)\VStart` → `D:`。
/// UNC / 相对路径返回 None，不猜测。
fn path_drive(path: &Path) -> Option<String> {
    let s = path.to_string_lossy();
    let b = s.as_bytes();
    if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
        Some(s[..2].to_string())
    } else {
        None
    }
}

/// `VS:` 的默认还原根。
///
/// VStart 用 `VS:` 记「当年那台机器上软件所在的盘」，后面跟的是盘内的各种目录
/// （`VS:\Program Files\...`、`VS:\usersoft\...`、`VS:\soft\...`），本质就是一个盘符。
/// 本机数据里的盘符早已失效，不能再用当前系统盘顶上——软件常常不在系统盘
/// （本机系统盘 C:，但软件全装在 D:，`VS:` 指向的正是 D:）。
///
/// 最可靠的本地线索是 VStart 自己的安装盘：软件通常和它装在同一块盘。
/// 从 `install_dir` 取盘符即可覆盖绝大多数情况；用户仍可在导入对话框里手动改
/// 「VS: 指向」覆盖它。取不到盘符（UNC / 相对路径）时退回系统盘。
pub fn default_vs_root(install_dir: &Path) -> String {
    path_drive(install_dir).unwrap_or_else(default_system_root)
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
    //   #MonitorOff、#ShutDown …… 系统动作（GStart 能等价实现，见 launcher::run_builtin）
    //   >1+、>1- …… 音量调节（同上）
    //   !EasyPanel、!万年历 …… 内置插件窗口，无法复刻
    if raw.starts_with('#') || raw.starts_with('!') || raw.starts_with('>') {
        if crate::launcher::is_runnable_builtin(raw) {
            return (raw.to_string(), None, None);
        }
        return (
            raw.to_string(),
            None,
            Some("音速启动内置插件，GStart 无法复刻".into()),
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
        // 系统动作 / 音量调节能等价实现，收成 `command` 类型；
        // 只有 `!插件` 这种真的做不了，才标 unsupported
        return if crate::launcher::is_runnable_builtin(target) {
            "command"
        } else {
            "unsupported"
        };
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
pub struct PreviewSection {
    pub name: String,
    pub entries: Vec<PreviewEntry>,
    pub usable: usize,
}

/// 一级分组：对应一个 `.vst`（`index.vsi` 里的名字，如「我的程序」）。
/// 二级分组：`.vst` 内部的 `+标题` 分段（如「常用功能」「常用软件」）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewGroup {
    pub name: String,
    pub icon_tag: String,
    pub sections: Vec<PreviewSection>,
    pub total: usize,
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
        // 系统动作没有实体文件，但一定可用
        "command" => true,
        "unsupported" => false,
        _ if is_system_program(&target) => true,
        _ => Path::new(&target).exists(),
    };

    let problem = problem.or_else(|| {
        if kind == "unsupported" {
            Some("音速启动内置插件，GStart 无法复刻".to_string())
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

/// 把一个 `.vst` 的原始分段转成预览分类（一级分类 + 二级分组）。
fn push_category(
    groups: &mut Vec<PreviewGroup>,
    name: &str,
    tag: &str,
    sections: Vec<RawSection>,
    ctx: &ResolveCtx,
) {
    let sections: Vec<PreviewSection> = sections
        .into_iter()
        .map(|raw| {
            let entries: Vec<PreviewEntry> =
                raw.entries.iter().map(|e| build_entry(e, ctx)).collect();
            let usable = entries.iter().filter(|e| e.problem.is_none()).count();
            // 没有标题行的老数据，用一级分类名兜底，避免出现无名分组
            let title = if raw.title.trim().is_empty() {
                name.to_string()
            } else {
                raw.title.trim().to_string()
            };
            PreviewSection {
                name: title,
                entries,
                usable,
            }
        })
        .collect();
    let total: usize = sections.iter().map(|s| s.entries.len()).sum();
    let usable: usize = sections.iter().map(|s| s.usable).sum();
    groups.push(PreviewGroup {
        name: name.to_string(),
        icon_tag: tag.to_string(),
        sections,
        total,
        usable,
    });
}

fn build_preview(user_dir: &Path, ctx: &ResolveCtx) -> Preview {
    let index = parse_index(user_dir);
    let mut groups: Vec<PreviewGroup> = Vec::new();

    for (name, tag) in &index {
        let sections = parse_vst(&user_dir.join(format!("{name}.vst")));
        push_category(&mut groups, name, tag, sections, ctx);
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
                push_category(&mut groups, &name, "", parse_vst(&path), ctx);
            }
        }
    }

    let total: usize = groups.iter().map(|g| g.total).sum();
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
        push(PathBuf::from(format!(
            "{drive}\\Program Files (x86)\\VStart"
        )));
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
///
/// 解析整份 VStart 数据要读几百个条目、核对目标是否存在，属于可能卡上几秒的活，
/// 放到后台线程，别占 UI 线程（否则解析期间窗口按钮会全部失灵）。
#[tauri::command]
pub async fn preview_vstart(
    install_dir: String,
    vs_root: Option<String>,
    vu_root: Option<String>,
) -> Result<Preview, String> {
    crate::commands::offload(move || preview_vstart_impl(install_dir, vs_root, vu_root)).await
}

fn preview_vstart_impl(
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
    // install 下面要 move 进 ctx，默认值先算好。
    let vs_root = vs_root.unwrap_or_else(|| default_vs_root(&install));
    let ctx = ResolveCtx {
        install_dir: install,
        vs_root,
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
    /// 只导入这些分组；为空表示全部。
    /// 每项是 `一级分类\u{1}二级分组`，只给分类名表示该分类下全部分组。
    #[serde(default)]
    pub groups: Option<Vec<String>>,
    /// 跳过目标不存在的条目（网址与内置项不受影响）
    #[serde(default)]
    pub skip_missing: bool,
    /// 导入前先清掉上一次导入的数据（分组/标签/条目 id 都以 `*-vstart-` 开头）
    #[serde(default)]
    pub replace_previous: bool,
    /// 把安装目录下的目标路径存成 `./` 相对形式；换机器/挪目录后改一次基准即可继续用
    #[serde(default)]
    pub relative_paths: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub tabs_created: usize,
    pub groups_created: usize,
    pub groups_merged: usize,
    pub shortcuts_created: usize,
    pub icons_filled: usize,
    /// 其中来自音速启动图标缓存的数量（目标已失效也补上了）
    pub icons_from_cache: usize,
    pub skipped_missing: usize,
    pub skipped_unsupported: usize,
    pub messages: Vec<String>,
}

/// 一次导入的计划：待写入的标签页/分组/快捷方式，加上各类跳过计数。
pub struct ImportPlan {
    pub tabs: Vec<crate::models::tab::Tab>,
    pub groups: Vec<crate::models::group::Group>,
    pub shortcuts: Vec<crate::models::shortcut::Shortcut>,
    pub groups_merged: usize,
    pub skipped_missing: usize,
    pub skipped_unsupported: usize,
    /// 被跳过的内置插件名字：只报一个数量，用户不知道少了什么
    pub skipped_unsupported_names: Vec<String>,
}

/// 库里已有数据的快照，用于去重与续编号（纯数据，便于构造测试）。
#[derive(Default)]
pub struct ExistingState {
    /// 已被占用的标签页 type（表上有唯一约束）
    pub tab_types: std::collections::HashSet<String>,
    /// 标签页名 → type：同名分类再次导入时复用它，避免堆出「我的程序」「我的程序-2」
    pub tab_type_by_name: std::collections::HashMap<String, String>,
    /// `分组类型\u{1}分组名` → 分组 id
    pub group_ids: std::collections::HashMap<String, String>,
    pub next_tab_order: i32,
    pub next_group_order: i32,
}

/// 二级分隔符：选择项的 key 用 `一级分类\u{1}二级分组`，避免名字里带 `/` 之类造成歧义。
pub const SECTION_SEP: char = '\u{1}';

pub fn section_key(category: &str, section: &str) -> String {
    format!("{category}{SECTION_SEP}{section}")
}

/// 由分类名生成标签页 `type`：界面靠它把分组归到标签下，且表上有唯一约束，
/// 所以重名时依次加 `-2`、`-3`。
fn unique_tab_type(name: &str, taken: &mut std::collections::HashSet<String>) -> String {
    let slug: String = name
        .trim()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(&c) {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();
    let slug = slug.trim_matches('_').to_string();
    let base = if slug.is_empty() {
        "vstart".to_string()
    } else {
        slug
    };
    let mut candidate = base.clone();
    let mut n = 2;
    while taken.contains(&candidate) {
        candidate = format!("{base}-{n}");
        n += 1;
    }
    taken.insert(candidate.clone());
    candidate
}

/// VStart 的 `index.vsi` 图标标签 → 标签页图标（它自带的图标名，如 `Laptop`/`Orange`）
/// 把 VStart 的图标标签映射成本软件的图标名。
///
/// 返回 `i:<name>` 形式，对应前端 `components/common/Icon.tsx` 里的内置线性图标。
/// 早期版本这里返回 emoji，界面上会混进彩色卡通图标，现已统一为线性图标。
fn tab_icon_for(tag: &str) -> String {
    let lower = tag.to_lowercase();
    let name = if lower.contains("laptop") || tag.contains("电脑") {
        "monitor"
    } else if lower.contains("home") || tag.contains("文件") {
        "folder"
    } else if lower.contains("orange") {
        "star"
    } else if tag.contains("网") {
        "globe"
    } else if tag.contains("软") {
        "package"
    } else {
        "pin"
    };
    format!("i:{name}")
}

/// 把预览结果转成待写入的记录（纯函数，不碰数据库，便于直接验证）。
///
/// 层级映射：VStart 的一级分类 → 本软件的**标签页**，二级分组 → 标签页下的**分组**。
/// 两者正好都是两级，直接对齐，用户看到的层级和原来一致。
///
/// 三个刻意的设计：
/// - 同名（类型+名称）分组已存在时**复用其 id 追加**，而不是再建一个——用户可能重复点导入；
/// - `group_type` 一律取标签页的 type：界面按 `groupType === tab.type` 过滤分组，
///   若按内容类型（url/application）来设，网址分组会被扔进别的标签页而不是它自己的；
/// - 未提供选择集时导入全部；选择集里给分类名表示该分类全选。
pub fn build_plan(
    preview: &Preview,
    selected: Option<&std::collections::HashSet<String>>,
    skip_missing: bool,
    existing: &ExistingState,
    stamp: i64,
) -> ImportPlan {
    use crate::models::group::Group;
    use crate::models::shortcut::Shortcut;
    use crate::models::tab::Tab;

    let mut tabs: Vec<Tab> = Vec::new();
    let mut groups: Vec<Group> = Vec::new();
    let mut shortcuts: Vec<Shortcut> = Vec::new();
    let mut groups_merged = 0usize;
    let mut skipped_missing = 0usize;
    let mut skipped_unsupported = 0usize;
    let mut skipped_unsupported_names: Vec<String> = Vec::new();

    let mut tab_types = existing.tab_types.clone();
    let mut group_ids = existing.group_ids.clone();
    let mut next_tab_order = existing.next_tab_order;
    let mut next_group_order = existing.next_group_order;

    for category in &preview.groups {
        let wanted: Vec<&PreviewSection> = category
            .sections
            .iter()
            .filter(|s| {
                let Some(sel) = selected else { return true };
                sel.contains(&section_key(&category.name, &s.name)) || sel.contains(&category.name)
            })
            .collect();
        if wanted.is_empty() {
            continue;
        }

        let (tab_type, tab_is_new) = match existing.tab_type_by_name.get(&category.name) {
            // 同名分类已有标签页：沿用它，分组才能按「类型+名称」合并进去
            Some(t) => {
                tab_types.insert(t.clone());
                (t.clone(), false)
            }
            None => (unique_tab_type(&category.name, &mut tab_types), true),
        };
        if tab_is_new {
            tabs.push(Tab {
                id: format!("tab-vstart-{stamp}-{}", tabs.len()),
                name: category.name.clone(),
                icon: tab_icon_for(&category.icon_tag),
                r#type: tab_type.clone(),
                sort_order: next_tab_order,
            });
            next_tab_order += 1;
        }

        for section in wanted {
            let (group_id, is_new) = match group_ids
                .get(&format!("{tab_type}{SECTION_SEP}{}", section.name))
                .cloned()
            {
                Some(id) => (id, false),
                None => {
                    let id = format!("grp-vstart-{stamp}-{}", groups.len());
                    groups.push(Group {
                        id: id.clone(),
                        name: section.name.clone(),
                        group_type: tab_type.clone(),
                        icon: None,
                        sort_order: next_group_order,
                        is_expanded: true,
                        is_locked: false,
                        password: None,
                        bg_color: None,
                        created_at: stamp,
                    });
                    next_group_order += 1;
                    group_ids.insert(
                        format!("{tab_type}{SECTION_SEP}{}", section.name),
                        id.clone(),
                    );
                    (id, true)
                }
            };
            if !is_new {
                groups_merged += 1;
            }

            // 排序接在已排好的条目之后，组内保持 VStart 原有顺序
            let base_order = shortcuts.len() as i32;
            for (i, entry) in section.entries.iter().enumerate() {
                if entry.kind == "unsupported" {
                    skipped_unsupported += 1;
                    skipped_unsupported_names.push(if entry.name.trim().is_empty() {
                        entry.target.clone()
                    } else {
                        entry.name.clone()
                    });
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
                    // 图标在导入时由后端统一提取（见 fill_icons），这里先占位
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
    }

    ImportPlan {
        tabs,
        groups,
        shortcuts,
        groups_merged,
        skipped_missing,
        skipped_unsupported,
        skipped_unsupported_names,
    }
}

/// 音速启动内置动作自带的图标文件（`<安装目录>\Icons\System\<名>.ico`）。
///
/// 这些动作没有可执行文件，实时提取必然失败；而音速启动自己带了一套图标
/// （索引里写成 `#System\ShutDown` 这样的标记）。关屏与音量两条的图标名
/// 和 target 不同名（`#MonitorOff` → `Monitor`、`>1+` → `MMSYS`），所以有一张小映射表。
///
/// 「我的电脑 / 我的文档 / 回收站 / 控制面板」走的是 `*Explorer.exe /n,::{GUID}`，
/// 实时提取只会拿到 explorer 自己的图标，这里按参数里的 GUID 换成对应的那张。
fn builtin_icon_file(install_dir: &Path, target: &str, args: &str) -> Option<PathBuf> {
    let key = target.trim();
    let name = if key.eq_ignore_ascii_case("#MonitorOff") {
        "Monitor"
    } else if key == ">1+" || key == ">1-" {
        "MMSYS"
    } else if let Some(rest) = key.strip_prefix('#') {
        // #ShutDown / #ReBoot / #LogOut / #LockMe …… 图标名与标记同名
        rest
    } else if key.eq_ignore_ascii_case("Explorer.exe") || key.eq_ignore_ascii_case("rundll32.exe") {
        let a = args.to_lowercase();
        if a.contains("450d8fba-ad25-11d0-98a8-0800361b1103") {
            "MyDocument"
        } else if a.contains("645ff040-5081-101b-9f08-00aa002f954e") {
            "Recycle"
        } else if a.contains("control_rundll") {
            "ControlPanel"
        } else {
            return None;
        }
    } else {
        return None;
    };
    if name.is_empty() {
        return None;
    }
    let path = install_dir
        .join("Icons")
        .join("System")
        .join(format!("{name}.ico"));
    path.is_file().then_some(path)
}

/// 给导入的条目补图标。
///
/// 导入是后端一次性写入的，不像手动添加那样会走前端的 `extract_icon`，
/// 所以这里补一遍本地图标提取（exe/lnk/文件夹/文件都支持）。
/// 网址不在这里抓 favicon：那要走网络，几百条会把导入拖成"卡住"，
/// 留给用户按需刷新。提取失败保持 None，界面用默认图标兜底。
/// 补图标的结果。
#[derive(Debug, Clone, Default)]
pub struct IconFillResult {
    /// 实时从目标文件提取到的
    pub live: usize,
    /// 从音速启动图标缓存补到的（目标已失效时仍然有效）
    pub cached: usize,
    /// 缓存不可用时的说明；为 None 表示缓存不存在（干净环境，无需提示）
    pub cache_note: Option<String>,
}

/// 给导入的条目补图标：优先实时提取，失败再用音速启动的图标缓存兜底。
///
/// 音速启动自己有一份图标缓存库（`VIcon.VDB`），所以它的老条目即使目标程序被
/// 移动或删除也照样显示图标。GStart 是实时提取，路径一失效就是空白——
/// 这是「VStart 有图标、我们没有」的真正原因，这里用它的缓存把缺口补上。
pub fn fill_icons(
    shortcuts: &mut [crate::models::shortcut::Shortcut],
    install_dir: &str,
) -> IconFillResult {
    let mut result = IconFillResult::default();
    let cache = match crate::commands::vicon::VIconCache::load(install_dir) {
        Ok(cache) => Some(cache),
        Err(err) => {
            // 「没有缓存文件」是干净环境的常态，不必打扰用户；
            // 被占用（音速启动还开着）才是能修的问题，要说出来并给下一步
            if err != crate::commands::vicon::LoadError::Missing {
                result.cache_note = Some(match err {
                    crate::commands::vicon::LoadError::Locked => format!(
                        "{}；退出音速启动后重新导入一次，失效路径的图标就能补上",
                        err.message()
                    ),
                    _ => err.message().to_string(),
                });
            }
            None
        }
    };

    for s in shortcuts.iter_mut() {
        if s.shortcut_type == "url" || s.shortcut_type == "unsupported" {
            continue;
        }
        // 系统动作 / 音量 / shell 特殊项：优先用音速启动自带的那套图标
        let args = s.args.as_deref().unwrap_or("");
        if let Some(ico) = builtin_icon_file(Path::new(install_dir), &s.target, args) {
            if let Ok(data_url) = crate::commands::icons::extract_icon(&ico.to_string_lossy()) {
                if data_url.starts_with("data:image/") {
                    s.icon_cache = Some(data_url);
                    result.live += 1;
                    continue;
                }
            }
        }
        if let Ok(data_url) = crate::commands::icons::extract_icon(&s.target) {
            if data_url.starts_with("data:image/") {
                s.icon_cache = Some(data_url);
                result.live += 1;
                continue;
            }
        }
        if let Some(data_url) = cache.as_ref().and_then(|c| c.icon_for(&s.name)) {
            s.icon_cache = Some(data_url);
            result.cached += 1;
        }
    }
    result
}

/// 把预览结果写进数据库。
///
/// 整份导入会解析几百条、逐个补图标再批量写库，同样必须离开 UI 线程。
#[tauri::command]
pub async fn import_vstart(
    app: tauri::AppHandle,
    options: ImportOptions,
) -> Result<ImportReport, String> {
    crate::commands::offload(move || import_vstart_blocking(app, options)).await
}

fn import_vstart_blocking(
    app: tauri::AppHandle,
    options: ImportOptions,
) -> Result<ImportReport, String> {
    use crate::models::group::Group;
    use tauri::Manager;

    let preview = preview_vstart_impl(
        options.install_dir.clone(),
        options.vs_root.clone(),
        options.vu_root.clone(),
    )?;

    let state = app.state::<crate::AppState>();
    let stamp = chrono::Utc::now().timestamp();

    // 先清掉上一次导入的数据，避免用户重复导入时出现两份
    let removed = if options.replace_previous {
        let mut db = state.db.lock().map_err(|e| e.to_string())?;
        db.delete_vstart_imports().map_err(|e| e.to_string())?
    } else {
        0
    };

    let existing = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let tabs = db.get_all_tabs().map_err(|e| e.to_string())?;
        let groups: Vec<Group> = db.get_all_groups().map_err(|e| e.to_string())?;
        ExistingState {
            tab_types: tabs.iter().map(|t| t.r#type.clone()).collect(),
            tab_type_by_name: tabs
                .iter()
                .map(|t| (t.name.clone(), t.r#type.clone()))
                .collect(),
            group_ids: groups
                .iter()
                .map(|g| {
                    (
                        format!("{}{SECTION_SEP}{}", g.group_type, g.name),
                        g.id.clone(),
                    )
                })
                .collect(),
            next_tab_order: tabs.iter().map(|t| t.sort_order).max().unwrap_or(-1) + 1,
            next_group_order: groups.iter().map(|g| g.sort_order).max().unwrap_or(-1) + 1,
        }
    };

    let selected = options.groups.as_ref().map(|v| {
        v.iter()
            .cloned()
            .collect::<std::collections::HashSet<String>>()
    });

    let mut plan = build_plan(
        &preview,
        selected.as_ref(),
        options.skip_missing,
        &existing,
        stamp,
    );

    let mut messages = Vec::new();
    if removed > 0 {
        messages.push(format!("已清除上次导入的 {removed} 个分组"));
    }
    if plan.shortcuts.is_empty() {
        messages.push("没有可导入的条目".to_string());
        return Ok(ImportReport {
            tabs_created: 0,
            groups_created: 0,
            groups_merged: plan.groups_merged,
            shortcuts_created: 0,
            icons_filled: 0,
            icons_from_cache: 0,
            skipped_missing: plan.skipped_missing,
            skipped_unsupported: plan.skipped_unsupported,
            messages,
        });
    }

    // 图标必须在写库前补上：导入走的是后端批量插入，不会经过前端的 extract_icon
    let fill = fill_icons(&mut plan.shortcuts, &options.install_dir);
    let icons_filled = fill.live + fill.cached;

    // 相对化放在提取图标之后：fill_icons 要用绝对路径才能取到图标；
    // 转成 ./ 形式后再写库，启动时由 launch_shortcut 按基准目录还原。
    let mut relativized = 0usize;
    if options.relative_paths {
        for shortcut in plan.shortcuts.iter_mut() {
            if let Some(rel) = crate::paths::to_relative(&shortcut.target, &options.install_dir) {
                shortcut.target = rel;
                relativized += 1;
            }
            if let Some(wd) = shortcut.work_dir.clone() {
                if let Some(rel) = crate::paths::to_relative(&wd, &options.install_dir) {
                    shortcut.work_dir = Some(rel);
                }
            }
        }
    }

    {
        let mut db = state.db.lock().map_err(|e| e.to_string())?;
        db.insert_import_batch(&plan.tabs, &plan.groups, &plan.shortcuts)
            .map_err(|e| format!("写入数据库失败：{e}"))?;
        // 基准目录设为本次的 VStart 安装目录；相对目标靠它解析。
        // 用户在设置里改这个目录即可整体搬家。
        if options.relative_paths {
            db.set_config("relativeBaseDir", options.install_dir.trim())
                .map_err(|e| format!("保存相对路径基准目录失败：{e}"))?;
        }
        // 记下音速启动的安装位置：日后「缓存图标」时若目标已失效，
        // 还能回到它的图标缓存库（VIcon.VDB）里找补。
        db.set_config("vstartInstallDir", options.install_dir.trim())
            .map_err(|e| format!("保存音速启动安装目录失败：{e}"))?;
    }

    if relativized > 0 {
        messages.push(format!("{relativized} 条目标已存为相对路径"));
    }

    if fill.cached > 0 {
        messages.push(format!(
            "{} 个图标取自音速启动的图标缓存（目标已失效也能显示）",
            fill.cached
        ));
    }
    if let Some(note) = fill.cache_note {
        messages.push(note);
    }

    if plan.skipped_missing > 0 {
        messages.push(format!("{} 条目标不存在已跳过", plan.skipped_missing));
    }
    if plan.skipped_unsupported > 0 {
        // 把名字列出来：只报数量，用户不知道到底少了哪几条
        let names = plan.skipped_unsupported_names.join("、");
        messages.push(format!(
            "{} 条是音速启动自带插件（{}），GStart 无法复刻，已跳过",
            plan.skipped_unsupported, names
        ));
    }

    Ok(ImportReport {
        tabs_created: plan.tabs.len(),
        groups_created: plan.groups.len(),
        groups_merged: plan.groups_merged,
        shortcuts_created: plan.shortcuts.len(),
        icons_filled,
        icons_from_cache: fill.cached,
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
    fn default_vs_root_follows_install_drive() {
        // 核心回归：VS: 是软件所在盘，默认取 VStart 安装盘而不是系统盘。
        // 本机系统盘是 C:，但 VStart 与软件都在 D:，必须还原成 D:。
        assert_eq!(
            super::default_vs_root(Path::new(r"D:\Program Files (x86)\VStart")),
            "D:"
        );
        assert_eq!(super::default_vs_root(Path::new(r"C:\VStart")), "C:");
        assert_eq!(super::default_vs_root(Path::new(r"E:\soft\音速启动")), "E:");
        // 无盘符（UNC / 相对路径）时退回系统盘，不 panic
        let fallback = super::default_vs_root(Path::new(r"\\server\share\VStart"));
        assert_eq!(fallback, super::default_system_root());
    }

    #[test]
    fn vs_prefix_uses_resolved_root_not_system_drive() {
        // 端到端：安装盘 D: 作为 VS: 根，条目还原到 D 盘而非 C 盘。
        let ctx = ResolveCtx {
            install_dir: PathBuf::from(r"D:\Program Files (x86)\VStart"),
            vs_root: super::default_vs_root(Path::new(r"D:\Program Files (x86)\VStart")),
            vu_root: "C:\\Users\\me".into(),
        };
        assert_eq!(
            resolve_plain("VS:\\Program Files\\WindTerm_2.7.0\\WindTerm.exe", &ctx),
            "D:\\Program Files\\WindTerm_2.7.0\\WindTerm.exe"
        );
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
        assert_eq!(
            resolve_plain("VS:\\Program Files\\a.exe", &ctx),
            "C:\\Program Files\\a.exe"
        );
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
        assert_eq!(
            args.as_deref(),
            Some("/n,::{20D04FE0-3AEA-1069-A2D8-08002B30309D}")
        );
        assert!(problem.is_none());
    }

    #[test]
    fn runnable_builtin_actions_import_as_commands() {
        let ctx = ResolveCtx {
            install_dir: PathBuf::from("D:\\VStart"),
            vs_root: "C:".into(),
            vu_root: String::new(),
        };
        // 系统动作：能等价实现，导入成 command 且不再标记为问题
        for raw in [
            "#MonitorOff",
            "#ShutDown",
            "#ReBoot",
            "#LogOut",
            "#LockMe",
            ">1+",
            ">1-",
        ] {
            let (target, _, problem) = resolve_target(raw, &ctx);
            assert_eq!(target, raw, "{raw} 应原样保留");
            assert!(problem.is_none(), "{raw} 不该再被判为不支持");
            assert_eq!(classify(raw, ""), "command", "{raw} 类型应为 command");
        }
    }

    #[test]
    fn classify_detects_url_by_hint() {
        assert_eq!(classify("products.3lsoft.com", "#url"), "url");
        assert_eq!(classify("https://a.com", ""), "url");
    }

    #[test]
    fn internal_plugins_are_still_unsupported() {
        // `!` 插件是音速启动自己的窗口，做不了，只能如实标不支持
        let ctx = ResolveCtx {
            install_dir: PathBuf::from("D:\\VStart"),
            vs_root: "C:".into(),
            vu_root: String::new(),
        };
        for raw in ["!EasyPanel", "!万年历"] {
            let (_, _, problem) = resolve_target(raw, &ctx);
            assert!(problem.is_some(), "{raw} 应标记为不支持");
            assert_eq!(
                classify(raw, ""),
                "unsupported",
                "{raw} 类型应为 unsupported"
            );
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

    fn section(name: &str, entries: Vec<PreviewEntry>) -> PreviewSection {
        let usable = entries.iter().filter(|e| e.problem.is_none()).count();
        PreviewSection {
            name: name.into(),
            entries,
            usable,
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
                    sections: vec![
                        section(
                            "常用功能",
                            vec![
                                entry("记事本", "C:\\Windows\\notepad.exe", "application", true),
                                entry("回收站", "Explorer.exe", "application", true),
                                // 系统动作：能等价实现，导入成 command
                                entry("关闭显示器", "#MonitorOff", "command", true),
                                // 插件窗口：做不了，跳过但要把名字报出来
                                entry("简易收集面板", "!EasyPanel", "unsupported", false),
                            ],
                        ),
                        section(
                            "常用软件",
                            vec![entry("旧的失效项", "D:\\gone.exe", "application", false)],
                        ),
                    ],
                    total: 5,
                    usable: 3,
                },
                PreviewGroup {
                    name: "网址".into(),
                    icon_tag: "Home".into(),
                    sections: vec![section(
                        "收藏",
                        vec![
                            entry("A", "https://a.com", "url", true),
                            entry("B", "https://b.com", "url", true),
                        ],
                    )],
                    total: 2,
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
    fn builtin_icon_file_maps_real_icon_names() {
        use std::fs;
        let dir = std::env::temp_dir().join(format!("gstart-vico-{}", std::process::id()));
        let sys = dir.join("Icons").join("System");
        fs::create_dir_all(&sys).unwrap();
        for name in [
            "ShutDown",
            "Monitor",
            "MMSYS",
            "ReBoot",
            "Recycle",
            "ControlPanel",
        ] {
            fs::write(sys.join(format!("{name}.ico")), b"x").unwrap();
        }
        let ico = |t: &str, a: &str| {
            builtin_icon_file(&dir, t, a)
                .map(|p| p.file_name().unwrap().to_string_lossy().to_string())
        };

        // 与标记同名的直接取；不同名的走映射表
        assert_eq!(ico("#ShutDown", ""), Some("ShutDown.ico".to_string()));
        assert_eq!(ico("#MonitorOff", ""), Some("Monitor.ico".to_string()));
        assert_eq!(ico(">1-", ""), Some("MMSYS.ico".to_string()));
        // shell 特殊项：按参数里的 GUID 认
        assert_eq!(
            ico(
                "Explorer.exe",
                "/n,::{645FF040-5081-101B-9F08-00AA002F954E}"
            ),
            Some("Recycle.ico".to_string())
        );
        assert_eq!(
            ico("rundll32.exe", "shell32.dll,Control_RunDLL"),
            Some("ControlPanel.ico".to_string())
        );
        // 我的电脑没有专属图标，交给实时提取（explorer 自己的图标）
        assert_eq!(
            ico(
                "Explorer.exe",
                "/n,::{20D04FE0-3AEA-1069-A2D8-08002B30309D}"
            ),
            None
        );
        // 图标名对不上或不是内置动作时不要瞎猜
        assert_eq!(ico("#LockMe", ""), None);
        assert_eq!(ico("!EasyPanel", ""), None);
        assert_eq!(ico("C:\\a.exe", ""), None);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn plan_keeps_system_actions_but_skips_plugins() {
        let preview = sample_preview();
        let existing = ExistingState::default();
        let plan = build_plan(&preview, None, true, &existing, 1000);

        // 可用 5 条（2 程序 + 1 系统动作 + 2 网址），只剩插件与失效项各跳过 1
        assert_eq!(plan.shortcuts.len(), 5);
        assert_eq!(plan.skipped_unsupported, 1);
        assert_eq!(plan.skipped_missing, 1);
        // 跳过的插件名字要能被上层拼进提示
        assert_eq!(
            plan.skipped_unsupported_names,
            vec!["简易收集面板".to_string()]
        );
        // 系统动作以 `command` 类型入库，点击时才由 launcher 执行
        let command = plan
            .shortcuts
            .iter()
            .find(|s| s.name == "关闭显示器")
            .expect("系统动作应被导入");
        assert_eq!(command.shortcut_type, "command");
        assert_eq!(command.target, "#MonitorOff");
        // 一级分类 → 标签页（2 个），二级分组 → 分组（3 个）
        assert_eq!(plan.tabs.len(), 2);
        assert_eq!(plan.groups.len(), 3);
    }

    #[test]
    fn plan_maps_categories_to_tabs_and_sections_to_groups() {
        let preview = sample_preview();
        let existing = ExistingState::default();
        let plan = build_plan(&preview, None, true, &existing, 1000);

        // 图标存 `i:<name>`，对应前端内置线性图标；不能再产出 emoji
        let app_tab = plan.tabs.iter().find(|t| t.name == "我的程序").unwrap();
        assert_eq!(app_tab.icon, "i:monitor");
        let url_tab = plan.tabs.iter().find(|t| t.name == "网址").unwrap();
        assert_eq!(url_tab.icon, "i:folder");

        // 分组必须挂在各自标签页的 type 下，否则界面上会被过滤掉
        let names: Vec<&str> = plan.groups.iter().map(|g| g.name.as_str()).collect();
        assert_eq!(names, vec!["常用功能", "常用软件", "收藏"]);
        let app_groups: Vec<_> = plan
            .groups
            .iter()
            .filter(|g| g.group_type == app_tab.r#type)
            .collect();
        assert_eq!(app_groups.len(), 2, "「我的程序」下应有 2 个分组");
        let url_groups: Vec<_> = plan
            .groups
            .iter()
            .filter(|g| g.group_type == url_tab.r#type)
            .collect();
        assert_eq!(url_groups.len(), 1, "「网址」下应有 1 个分组");
    }

    #[test]
    fn plan_keeps_missing_entries_when_not_skipping() {
        let preview = sample_preview();
        let existing = ExistingState::default();
        let plan = build_plan(&preview, None, false, &existing, 1000);

        assert_eq!(plan.shortcuts.len(), 6); // 插件仍被跳过，失效项按设置保留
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
    fn unique_tab_type_avoids_collision_with_existing_types() {
        let mut taken: std::collections::HashSet<String> =
            ["我的程序".to_string()].into_iter().collect();
        // 与已有标签页同名的分类，type 必须自动让位，否则违反唯一约束
        assert_eq!(unique_tab_type("我的程序", &mut taken), "我的程序-2");
        assert_eq!(unique_tab_type("我的程序", &mut taken), "我的程序-3");
        assert_eq!(unique_tab_type(" 绿 软 ", &mut taken), "绿_软");
        assert_eq!(unique_tab_type("", &mut taken), "vstart");
    }

    #[test]
    fn plan_merges_into_existing_group_of_same_type_and_name() {
        let preview = sample_preview();
        let mut existing = ExistingState::default();
        // 同名标签页已存在：复用它的 type，分组按「类型+名称」并入
        existing
            .tab_type_by_name
            .insert("网址".to_string(), "网址".to_string());
        existing.tab_types.insert("网址".to_string());
        existing
            .group_ids
            .insert(section_key("网址", "收藏"), "grp-existing".to_string());

        let plan = build_plan(&preview, None, true, &existing, 1000);

        // 「我的程序」下两个分组新建，「网址/收藏」并入已有分组
        assert_eq!(plan.groups.len(), 2);
        assert_eq!(plan.groups_merged, 1);
        // 已有的「网址」标签页复用，只新建「我的程序」一个
        assert_eq!(plan.tabs.len(), 1);
        assert_eq!(plan.tabs[0].name, "我的程序");
        let urls: Vec<_> = plan
            .shortcuts
            .iter()
            .filter(|s| s.group_id == "grp-existing")
            .collect();
        assert_eq!(urls.len(), 2, "网址应写进已存在的分组");
    }

    #[test]
    fn plan_respects_section_selection() {
        let preview = sample_preview();
        let existing = ExistingState::default();
        let sel: std::collections::HashSet<String> =
            [section_key("网址", "收藏")].into_iter().collect();
        let plan = build_plan(&preview, Some(&sel), true, &existing, 1000);

        assert_eq!(plan.tabs.len(), 1);
        assert_eq!(plan.groups.len(), 1);
        assert_eq!(plan.groups[0].name, "收藏");
        assert_eq!(plan.shortcuts.len(), 2);
    }

    #[test]
    fn plan_treats_bare_category_name_as_select_all() {
        let preview = sample_preview();
        let existing = ExistingState::default();
        let sel: std::collections::HashSet<String> = ["我的程序".to_string()].into_iter().collect();
        let plan = build_plan(&preview, Some(&sel), true, &existing, 1000);

        assert_eq!(plan.tabs.len(), 1, "只勾分类名应导入该分类");
        assert_eq!(plan.groups.len(), 2, "该分类下的所有二级分组都要导入");
    }

    #[test]
    fn plan_generates_unique_ids_and_increasing_sort_order() {
        let preview = sample_preview();
        let mut existing = ExistingState::default();
        existing.next_group_order = 7;
        existing.next_tab_order = 3;
        let plan = build_plan(&preview, None, true, &existing, 1000);

        let mut ids: Vec<&str> = plan.shortcuts.iter().map(|s| s.id.as_str()).collect();
        let total = ids.len();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), total, "id 必须唯一");

        // 分组排序接着传入的起始值
        assert_eq!(plan.groups[0].sort_order, 7);
        assert_eq!(plan.groups[1].sort_order, 8);
        assert_eq!(plan.tabs[0].sort_order, 3);
        assert_eq!(plan.tabs[1].sort_order, 4);
    }

    /// UTF-8 → GBK 字节：测试造数据用（真实文件是 GBK 编码的，不能直接喂 UTF-8）。
    fn to_gbk(s: &str) -> Vec<u8> {
        use windows_sys::Win32::Globalization::WideCharToMultiByte;
        let wide: Vec<u16> = s.encode_utf16().collect();
        let mut buf = vec![0u8; wide.len() * 2 + 8];
        let n = unsafe {
            WideCharToMultiByte(
                936,
                0,
                wide.as_ptr(),
                wide.len() as i32,
                buf.as_mut_ptr(),
                buf.len() as i32,
                std::ptr::null(),
                std::ptr::null_mut(),
            )
        };
        buf.truncate(n.max(0) as usize);
        buf
    }

    /// 二级分组标题行必须被识别成标题，而不是丢弃/当成数据行。
    #[test]
    fn vst_plus_lines_become_sections() {
        let dir = std::env::temp_dir().join(format!("gstart-vst-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.vst");
        let row = |name: &str, target: &str| {
            format!(
                "{},{},#None,,,0,0,",
                encode(&to_gbk(name)),
                encode(&to_gbk(target))
            )
        };
        let body = format!(
            "VStart50,2020-01-01,2,3\r\n+{}\r\n{}\r\n{}\r\n+{}\r\n{}\r\n",
            encode(&to_gbk("常用功能")),
            row("记事本", "C:\\Windows\\notepad.exe"),
            row("计算器", "C:\\Windows\\calc.exe"),
            encode(&to_gbk("常用软件")),
            row("画图", "C:\\Windows\\mspaint.exe"),
        );
        std::fs::write(&path, body.as_bytes()).unwrap();

        let sections = parse_vst(&path);
        std::fs::remove_dir_all(&dir).ok();

        assert_eq!(sections.len(), 2, "应解析出两个二级分组");
        assert_eq!(sections[0].title, "常用功能");
        assert_eq!(sections[0].entries.len(), 2);
        assert_eq!(sections[0].entries[0].name, "记事本");
        assert_eq!(sections[1].title, "常用软件");
        assert_eq!(sections[1].entries.len(), 1);
        assert_eq!(sections[1].entries[0].name, "画图");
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
        let existing = ExistingState::default();
        let mut plan = build_plan(&preview, None, true, &existing, 1000);

        let mut db = crate::db::Database::open_memory().expect("内存库");
        let t0 = std::time::Instant::now();
        let icons = fill_icons(&mut plan.shortcuts, &ctx.install_dir.to_string_lossy());
        println!(
            "图标提取：实时 {}/{} 条成功，缓存补 {} 条，用时 {:?}",
            icons.live,
            plan.shortcuts.len(),
            icons.cached,
            t0.elapsed()
        );
        db.insert_import_batch(&plan.tabs, &plan.groups, &plan.shortcuts)
            .expect("批量写入");

        let with_icon = plan
            .shortcuts
            .iter()
            .filter(|s| s.icon_cache.is_some())
            .count();
        println!("落库后带图标 {with_icon} 条");
        assert!(with_icon > 0, "导入的条目应带上图标，否则界面全是默认图标");

        let tabs = db.get_all_tabs().unwrap();
        let groups = db.get_all_groups().unwrap();
        let total_shortcuts: usize = groups
            .iter()
            .map(|g| db.get_shortcuts_by_group(&g.id).unwrap().len())
            .sum();

        println!(
            "落库：{} 个标签页 / {} 个分组 / {} 条快捷方式（跳过失效 {}、内置 {}）",
            tabs.len(),
            groups.len(),
            total_shortcuts,
            plan.skipped_missing,
            plan.skipped_unsupported
        );
        for t in &tabs {
            println!("  标签页 [{}] type={}", t.name, t.r#type);
            for g in groups.iter().filter(|g| g.group_type == t.r#type) {
                let n = db.get_shortcuts_by_group(&g.id).unwrap().len();
                println!("    └─ [{}] {} 条", g.name, n);
            }
        }

        let imported_tabs = tabs
            .iter()
            .filter(|t| t.id.starts_with("tab-vstart-"))
            .count();
        assert_eq!(imported_tabs, plan.tabs.len());
        assert_eq!(groups.len(), plan.groups.len());
        assert_eq!(total_shortcuts, plan.shortcuts.len());
        assert!(plan.shortcuts.len() > 100, "真实数据应导入上百条");
        // 二级分组要真的落成独立分组，而不是全塞进一级
        assert!(
            groups.len() > tabs.len(),
            "每个一级分类下都应有多个二级分组"
        );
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
            println!(
                "  [{}] 可用 {}/{}，二级分组 {} 个",
                g.name,
                g.usable,
                g.total,
                g.sections.len()
            );
            for s in &g.sections {
                println!("    └─ [{}] 可用 {}/{}", s.name, s.usable, s.entries.len());
                for e in s.entries.iter().take(2) {
                    println!(
                        "        name={:?} kind={} exists={} target={}",
                        e.name, e.kind, e.exists, e.target
                    );
                }
            }
        }

        assert!(preview.total > 100, "真实数据应有上百条");
        assert!(preview.groups.len() >= 5, "应有至少 5 个一级分类");
        // 名称必须解出中文，否则说明编码/GBK 环节出错
        let has_chinese = preview
            .groups
            .iter()
            .flat_map(|g| g.sections.iter())
            .flat_map(|s| s.entries.iter())
            .any(|e| {
                e.name
                    .chars()
                    .any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c))
            });
        assert!(has_chinese, "应解析出中文名称");
        // 二级分组标题同样要解出中文
        let has_cn_section = preview
            .groups
            .iter()
            .flat_map(|g| g.sections.iter())
            .any(|s| {
                s.name
                    .chars()
                    .any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c))
            });
        assert!(has_cn_section, "二级分组标题应解析出中文");
    }
}
