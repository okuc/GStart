use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledTask {
    pub id: String,
    pub name: String,
    pub task_type: String,
    #[serde(default)]
    pub target: Option<String>,
    pub trigger_type: String,
    pub trigger_config: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub last_run: Option<i64>,
    #[serde(default = "now")]
    pub created_at: i64,
}

fn default_true() -> bool {
    true
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}
