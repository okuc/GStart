//! 网址快速登录：独立 WebView 窗口 + 加载完成后注入填充脚本。
//!
//! 三种模式：
//! - `fill`：只把账号密码填进表单，用户自己按登录
//! - `auto`：填充后自动点击登录按钮（或提交表单）
//! - `none`：等同普通网址快捷方式，用系统浏览器打开
//!
//! 密码在库里是 DPAPI 密文，只有真正要注入时才解密，且不出现在前端。

use crate::AppState;
use tauri::{Manager, State, WebviewUrl, WebviewWindowBuilder};

/// 登录窗口的 label 前缀，方便统一关闭
const LOGIN_LABEL: &str = "login";

/// 注入到页面里的填充脚本。
///
/// 选择器策略：先找 `input[type=password]`，再往它前面的兄弟节点里找
/// 第一个可见的 text/email/tel 输入框当账号 —— 比写死 `#username` 通用得多，
/// 国内常见站点（微博/知乎/京东）都能命中。
fn build_fill_script(user: &str, password: &str, auto_submit: bool) -> String {
    let user_json = serde_json::to_string(user).unwrap_or_else(|_| "\"\"".to_string());
    let pass_json = serde_json::to_string(password).unwrap_or_else(|_| "\"\"".to_string());
    format!(
        r#"
(function () {{
  var USER = {user_json};
  var PASS = {pass_json};
  var AUTO = {auto_submit};

  function visible(el) {{
    if (!el) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && el.type !== 'hidden' && !el.disabled && !el.readOnly;
  }}

  function setValue(el, value) {{
    var proto = Object.getPrototypeOf(el);
    var desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) {{ desc.set.call(el, value); }} else {{ el.value = value; }}
    el.dispatchEvent(new Event('input', {{ bubbles: true }}));
    el.dispatchEvent(new Event('change', {{ bubbles: true }}));
  }}

  // 登录框通常是页面 JS 后渲染的，init script 执行时 DOM 往往还没出来。
  // 所以这里按 300ms 轮询，最多试 20 次（约 6 秒），成功一次就停。
  var tries = 0;
  var timer = setInterval(function () {{
    tries++;
    if (window.__gstartLoginFilled || tries > 20) {{
      clearInterval(timer);
      return;
    }}

    var pw = Array.prototype.slice.call(document.querySelectorAll('input[type=password]')).filter(visible)[0];
    if (!pw) return;

    window.__gstartLoginFilled = true;
    clearInterval(timer);

    var user = null;
    var inputs = Array.prototype.slice.call(document.querySelectorAll('input'));
    var idx = inputs.indexOf(pw);
    for (var i = idx - 1; i >= 0; i--) {{
      var t = (inputs[i].type || 'text').toLowerCase();
      if (visible(inputs[i]) && (t === 'text' || t === 'email' || t === 'tel' || t === 'number')) {{
        user = inputs[i];
        break;
      }}
    }}

    if (user && USER) setValue(user, USER);
    setValue(pw, PASS);

    if (!AUTO) return;

    setTimeout(function () {{
      var btn = document.querySelector('button[type=submit], input[type=submit], .login-btn, .btn-login, #login-btn');
      if (btn) {{ btn.click(); return; }}
      var form = pw.closest('form');
      if (form) {{ form.submit(); return; }}
      pw.form && pw.form.submit();
    }}, 400);
  }}, 300);
}})();
"#
    )
}

/// 打开登录窗口并注入凭据。
///
/// 用 `initialization_script` 而不是等页面 load 后再 eval：
/// 单页应用登录框往往是 JS 后渲染的，init script 会在每次导航前注入，
/// 再配合脚本内的轮询重试，命中率高很多。
#[tauri::command]
pub fn open_login_window(
    app: tauri::AppHandle,
    url: String,
    user: String,
    password: String,
    auto_submit: bool,
) -> Result<(), String> {
    let target = normalize_url(&url);
    let label = format!("{LOGIN_LABEL}-{}", chrono::Local::now().timestamp_millis());

    // 已有登录窗口就先关掉，避免开一堆
    for (existing, win) in app.webview_windows() {
        if existing.starts_with(LOGIN_LABEL) {
            let _ = win.close();
        }
    }

    let parsed = target.parse().map_err(|e| format!("网址无法解析: {e}"))?;

    WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed))
        .title("极速登录")
        .inner_size(1100.0, 780.0)
        .center()
        .initialization_script(&build_fill_script(&user, &password, auto_submit))
        .build()
        .map_err(|e| format!("打开登录窗口失败: {e}"))?;

    Ok(())
}

/// 由快捷方式 id 触发登录（前端只需要传 id，密码不出后端）
#[tauri::command]
pub fn launch_login_shortcut(
    app: tauri::AppHandle,
    id: String,
    state: State<AppState>,
) -> Result<(), String> {
    let (mut shortcut, bases) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        let s = db
            .get_shortcut_by_id(&id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Shortcut not found: {id}"))?;
        db.increment_use_count(&id).map_err(|e| e.to_string())?;
        let candidates = crate::paths::candidate_bases(&db);
        (s, candidates)
    };

    // 相对目标（./）按候选基准目录还原，和普通启动保持一致
    shortcut.target = crate::paths::strip_wrapping_quotes(&shortcut.target);
    shortcut.target = crate::paths::resolve_stored_candidates(&shortcut.target, &bases);

    let mode = shortcut.login_mode.as_deref().unwrap_or("none");
    if mode == "none" {
        crate::launcher::open_url(&shortcut.target)?;
        return Ok(());
    }

    let stored = shortcut
        .login_password
        .as_deref()
        .ok_or_else(|| "该快捷方式没有保存密码".to_string())?;
    let password = crate::crypto::unprotect(stored)?;

    open_login_window(
        app,
        shortcut.target.clone(),
        shortcut.login_user.unwrap_or_default(),
        password,
        mode == "auto",
    )
}

fn normalize_url(target: &str) -> String {
    let trimmed = target.trim();
    let has_scheme = trimmed.contains("://")
        || trimmed.starts_with("mailto:")
        || trimmed.starts_with("file:")
        || trimmed.starts_with("ms-");
    if has_scheme {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn script_embeds_credentials_as_json() {
        let js = build_fill_script("a\"b", "pw\\d", false);
        assert!(js.contains(r#""a\"b""#), "账号应被 JSON 转义");
        assert!(js.contains(r#""pw\\d""#), "密码应被 JSON 转义");
        assert!(js.contains("var AUTO = false"));
    }

    #[test]
    fn auto_mode_sets_flag() {
        assert!(build_fill_script("u", "p", true).contains("var AUTO = true"));
    }

    #[test]
    fn does_not_leak_raw_quotes() {
        // 未转义的引号会把注入脚本截断，导致整段失效
        let js = build_fill_script("'; alert(1); //", "p", false);
        assert!(!js.contains("var USER = '';"));
    }

    #[test]
    fn normalizes_urls() {
        assert_eq!(normalize_url("weibo.com"), "https://weibo.com");
        assert_eq!(normalize_url("https://a.com"), "https://a.com");
    }
}
