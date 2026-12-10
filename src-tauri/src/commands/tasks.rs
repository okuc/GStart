use crate::models::task::ScheduledTask;
use crate::AppState;
use tauri::State;

#[tauri::command]
pub fn get_tasks(state: State<AppState>) -> Result<Vec<ScheduledTask>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.get_all_tasks().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_task(task: ScheduledTask, state: State<AppState>) -> Result<ScheduledTask, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.insert_task(&task).map_err(|e| e.to_string())?;
    Ok(task)
}

#[tauri::command]
pub fn update_task(id: String, task: ScheduledTask, state: State<AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.update_task(&id, &task).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_task(id: String, state: State<AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.delete_task(&id).map_err(|e| e.to_string())
}
