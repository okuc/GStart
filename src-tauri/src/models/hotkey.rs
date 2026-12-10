use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hotkey {
    pub id: String,
    pub name: String,
    pub key_combination: String,
    pub action_type: String,
    #[serde(default)]
    pub action_target: Option<String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_trigger_type")]
    pub trigger_type: String,
}

fn default_true() -> bool {
    true
}

fn default_trigger_type() -> String {
    "keyboard".to_string()
}
