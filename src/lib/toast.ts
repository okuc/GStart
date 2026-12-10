/**
 * 轻量提示条（toast）事件总线。
 *
 * 为什么需要它：早期各 store 出错时只 `console.error`，桌面应用里没人会开 devtools，
 * 于是「点了没反应」「设了热键不生效」这类问题用户完全无从判断。
 *
 * 与 dialogBus 同样走进程内总线、不用 Tauri 事件：省掉 IPC 往返，也不会遇到 emit 的广播语义。
 */

export type ToastKind = "error" | "info" | "success";

export interface ToastMessage {
  id: number;
  kind: ToastKind;
  text: string;
}

type Listener = (message: ToastMessage) => void;

const listeners = new Set<Listener>();
let seq = 0;

/** 推一条提示。默认按错误处理——绝大多数调用点都是「某事失败了」。 */
export function toast(text: string, kind: ToastKind = "error"): void {
  const message: ToastMessage = { id: ++seq, kind, text };
  for (const listener of listeners) {
    listener(message);
  }
}

/** 语义化包装：失败提示。 */
export function notifyError(err: unknown, prefix?: string): void {
  const detail =
    typeof err === "string"
      ? err
      : err instanceof Error
        ? err.message
        : String(err);
  toast(prefix ? `${prefix}：${detail}` : detail, "error");
}

/** 订阅提示事件，返回取消订阅函数。 */
export function onToast(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 仅供测试：清空订阅者，避免用例间互相干扰。 */
export function __resetToastBus(): void {
  listeners.clear();
  seq = 0;
}
