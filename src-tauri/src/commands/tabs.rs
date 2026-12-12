use crate::models::tab::Tab;
use crate::AppState;
use tauri::State;

#[tauri::command]
pub fn get_tabs(state: State<'_, AppState>) -> Result<Vec<Tab>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.get_all_tabs().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_tab(state: State<'_, AppState>, tab: Tab) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.insert_tab(&tab).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_tab(state: State<'_, AppState>, id: String, tab: Tab) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.update_tab(&id, &tab).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_tab(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.delete_tab(&id).map_err(|e| e.to_string())
}
