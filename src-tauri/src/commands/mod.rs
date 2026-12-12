pub mod config;
pub mod favicon;
pub mod groups;
pub mod hotkeys;
pub mod http;
pub mod icons;
pub mod importer;
pub mod login;
pub mod shortcuts;
pub mod skins;
pub mod system;
pub mod tabs;
pub mod tasks;
pub mod update;
pub mod vicon;
pub mod vstart;
pub mod window;

/// 把耗时逻辑挪到阻塞线程池执行。
///
/// 原因：Tauri 的同步命令是在 WebView 的 IPC 线程（Windows 上就是 UI 线程）里直接调的，
/// 命令体内只要有一次慢 I/O（读几百个图标、解析大文件、网络请求、整库备份），
/// 消息循环就被堵住 —— 用户看到的是「窗口关不掉 / 托盘菜单点了没反应 / 界面像卡死」。
/// 命令写成 `async` 后再用这里下沉到后台线程，UI 线程只负责收发消息。
pub(crate) async fn offload<T, F>(task: F) -> Result<T, String>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    match tauri::async_runtime::spawn_blocking(task).await {
        Ok(result) => result,
        Err(err) => Err(format!("后台任务异常：{err}")),
    }
}
