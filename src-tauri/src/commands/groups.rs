use crate::models::group::Group;
use crate::AppState;
use tauri::State;

#[tauri::command]
pub fn get_groups(state: State<AppState>) -> Result<Vec<Group>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.get_all_groups().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_group(group: Group, state: State<AppState>) -> Result<Group, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.insert_group(&group).map_err(|e| e.to_string())?;
    Ok(group)
}

#[tauri::command]
pub fn update_group(id: String, group: Group, state: State<AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.update_group(&id, &group).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_group(id: String, state: State<AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.delete_group(&id).map_err(|e| e.to_string())
}
