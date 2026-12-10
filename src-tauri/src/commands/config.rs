use crate::AppState;
use tauri::State;

#[tauri::command]
pub fn get_config(key: String, state: State<AppState>) -> Result<Option<String>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.get_config(&key).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_config(key: String, value: String, state: State<AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.set_config(&key, &value).map_err(|e| e.to_string())
}
