use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub id: String,
    pub name: String,
    #[serde(default = "default_group_type")]
    pub group_type: String,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub sort_order: i32,
    #[serde(default = "default_true")]
    pub is_expanded: bool,
    #[serde(default)]
    pub is_locked: bool,
    #[serde(default)]
    pub password: Option<String>,
    /// 分组自定义背景色（#rrggbb），为空使用主题默认
    #[serde(default)]
    pub bg_color: Option<String>,
    #[serde(default = "now")]
    pub created_at: i64,
}

fn default_group_type() -> String {
    "application".to_string()
}

fn default_true() -> bool {
    true
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}
