use crate::input_hook;
use crate::models::hotkey::Hotkey;
use crate::AppState;
use tauri::State;

#[tauri::command]
pub fn get_hotkeys(state: State<AppState>) -> Result<Vec<Hotkey>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.get_all_hotkeys().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_hotkey(hotkey: Hotkey, state: State<AppState>) -> Result<Hotkey, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.insert_hotkey(&hotkey).map_err(|e| e.to_string())?;
    Ok(hotkey)
}

#[tauri::command]
pub fn update_hotkey(id: String, hotkey: Hotkey, state: State<AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.update_hotkey(&id, &hotkey).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_hotkey(id: String, state: State<AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.delete_hotkey(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn register_mouse_hotkey(id: String, key_combination: String) -> Result<(), String> {
    input_hook::register_combo(&key_combination, &id);
    Ok(())
}

#[tauri::command]
pub fn unregister_mouse_hotkey(key_combination: String) -> Result<(), String> {
    input_hook::unregister_combo(&key_combination);
    Ok(())
}

/// 开始录制鼠标热键：接下来按下的中键/侧键组合会通过 mouse-combo-captured 事件上报。
#[tauri::command]
pub fn start_mouse_capture() -> Result<(), String> {
    input_hook::start_capture();
    Ok(())
}

/// 取消鼠标热键录制。
#[tauri::command]
pub fn stop_mouse_capture() -> Result<(), String> {
    input_hook::stop_capture();
    Ok(())
}
