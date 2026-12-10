/**
 * 应用内对话框事件总线。
 *
 * 对话框统一由 GroupPanel 托管，标题栏/托盘只发「打开某个对话框」的意图。
 * 走本地总线而不是 Tauri 事件：不需要 IPC 往返，也不会被 emit 的广播语义坑到。
 */

type DialogName = "settings" | "skin" | "hotkey" | "task" | "plugin" | "about";
type Listener = (name: DialogName) => void;

const listeners = new Set<Listener>();

export function openDialog(name: DialogName) {
  for (const listener of listeners) {
    listener(name);
  }
}

export function onOpenDialog(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
