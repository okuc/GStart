use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shortcut {
    pub id: String,
    pub name: String,
    pub target: String,
    #[serde(default)]
    pub icon_path: Option<String>,
    #[serde(default)]
    pub icon_cache: Option<String>,
    #[serde(default)]
    pub args: Option<String>,
    #[serde(default)]
    pub work_dir: Option<String>,
    #[serde(default = "default_run_type")]
    pub run_type: String,
    #[serde(default = "default_shortcut_type")]
    pub shortcut_type: String,
    pub group_id: String,
    #[serde(default)]
    pub sort_order: i32,
    #[serde(default)]
    pub use_count: u32,
    #[serde(default)]
    pub last_used: Option<i64>,
    #[serde(default = "now")]
    pub created_at: i64,
    #[serde(default)]
    pub hotkey: Option<String>,
    #[serde(default)]
    pub note: Option<String>,
    /// 网址快速登录：`none` | `fill` | `auto`（自动填充并提交）
    #[serde(default)]
    pub login_mode: Option<String>,
    #[serde(default)]
    pub login_user: Option<String>,
    /// DPAPI 密文（`dpapi:base64`），不直接给前端看
    #[serde(default, skip_serializing)]
    pub login_password: Option<String>,
    /// 便于前端判断“是否已保存密码”，不需要把密文传出去
    #[serde(default)]
    pub has_password: Option<bool>,
}

fn default_run_type() -> String {
    "normal".to_string()
}

fn default_shortcut_type() -> String {
    "application".to_string()
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}
