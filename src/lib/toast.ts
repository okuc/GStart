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
  /** 粘性提示不会自动消失，靠 updateToast/dismissToast 收尾（批量任务的进度用）。 */
  sticky?: boolean;
  /** 置位表示「请把这条移除」。 */
  dismissed?: boolean;
}

type Listener = (message: ToastMessage) => void;

const listeners = new Set<Listener>();
let seq = 0;

/** 推一条提示。默认按错误处理——绝大多数调用点都是「某事失败了」。返回 id 便于后续更新。 */
export function toast(
  text: string,
  kind: ToastKind = "error",
  options: { sticky?: boolean } = {},
): number {
  const message: ToastMessage = { id: ++seq, kind, text, sticky: options.sticky };
  for (const listener of listeners) {
    listener(message);
  }
  return message.id;
}

/**
 * 就地更新一条提示。
 * 长任务（批量提取图标、扫描目录）用它把「正在处理 12/284」刷在同一条上，
 * 不会像反复 toast 那样堆满屏幕。
 */
export function updateToast(id: number, text: string, kind: ToastKind = "info"): void {
  const message: ToastMessage = { id, kind, text };
  for (const listener of listeners) {
    listener(message);
  }
}

/** 移除一条提示（长任务结束后收掉进度条）。 */
export function dismissToast(id: number): void {
  const message: ToastMessage = { id, kind: "info", text: "", dismissed: true };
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

/**
 * 启动类失败：后端错误自带「启动失败：原因 + 实际路径」，
 * 只在没有前缀时补一个，避免出现「启动失败：启动失败：……」。
 */
export function notifyLaunchError(err: unknown): void {
  const detail =
    typeof err === "string"
      ? err
      : err instanceof Error
        ? err.message
        : String(err);
  toast(detail.startsWith("启动失败") ? detail : `启动失败：${detail}`, "error");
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
