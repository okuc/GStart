import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  toast,
  notifyError,
  notifyLaunchError,
  updateToast,
  dismissToast,
  onToast,
  __resetToastBus,
  type ToastMessage,
} from "../toast";

describe("toast 总线", () => {
  beforeEach(() => {
    __resetToastBus();
  });

  it("toast 默认按错误类型推送", () => {
    const received: ToastMessage[] = [];
    onToast((m) => received.push(m));
    toast("出错了");
    expect(received).toHaveLength(1);
    expect(received[0].kind).toBe("error");
    expect(received[0].text).toBe("出错了");
  });

  it("每次推送的 id 递增，便于 React 列表去重", () => {
    const ids: number[] = [];
    onToast((m) => ids.push(m.id));
    toast("a");
    toast("b");
    expect(ids[1]).toBeGreaterThan(ids[0]);
  });

  it("cancel 后不再收到消息", () => {
    const spy = vi.fn();
    const off = onToast(spy);
    toast("first");
    off();
    toast("second");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("多个订阅者都会收到同一条消息", () => {
    const a = vi.fn();
    const b = vi.fn();
    onToast(a);
    onToast(b);
    toast("broadcast");
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  describe("notifyError", () => {
    it("字符串错误原样保留", () => {
      const received: ToastMessage[] = [];
      onToast((m) => received.push(m));
      notifyError("权限被拒绝");
      expect(received[0].text).toBe("权限被拒绝");
    });

    it("Error 实例取 message", () => {
      const received: ToastMessage[] = [];
      onToast((m) => received.push(m));
      notifyError(new Error("database is locked"));
      expect(received[0].text).toBe("database is locked");
    });

    it("带前缀时用中文冒号拼接", () => {
      const received: ToastMessage[] = [];
      onToast((m) => received.push(m));
      notifyError("路径无效", "添加快捷方式失败");
      expect(received[0].text).toBe("添加快捷方式失败：路径无效");
    });

    it("非 Error 对象也不会抛异常", () => {
      const received: ToastMessage[] = [];
      onToast((m) => received.push(m));
      notifyError(undefined, "操作失败");
      expect(received[0].kind).toBe("error");
      expect(received[0].text).toContain("操作失败");
    });
  });

  describe("notifyLaunchError", () => {
    it("后端已带前缀时不再叠加", () => {
      const received: ToastMessage[] = [];
      onToast((m) => received.push(m));
      notifyLaunchError("启动失败：找不到目标文件\nD:\\a\\b.exe");
      expect(received[0].text.match(/启动失败/g)).toHaveLength(1);
      expect(received[0].text).toContain("D:\\a\\b.exe");
    });

    it("其它错误补上启动失败前缀", () => {
      const received: ToastMessage[] = [];
      onToast((m) => received.push(m));
      notifyLaunchError("Shortcut not found: abc");
      expect(received[0].text).toBe("启动失败：Shortcut not found: abc");
    });
  });

  it("__resetToastBus 清空订阅者（避免用例互相干扰）", () => {
    const spy = vi.fn();
    onToast(spy);
    __resetToastBus();
    toast("after reset");
    expect(spy).not.toHaveBeenCalled();
  });

  describe("长任务进度条（sticky + 就地更新）", () => {
    it("sticky 提示带标记，且 toast 返回可用 id", () => {
      const received: ToastMessage[] = [];
      onToast((m) => received.push(m));
      const id = toast("正在处理…", "info", { sticky: true });
      expect(received[0].id).toBe(id);
      expect(received[0].sticky).toBe(true);
    });

    it("updateToast 复用同一个 id，不会新增一条", () => {
      const received: ToastMessage[] = [];
      onToast((m) => received.push(m));
      const id = toast("正在处理…", "info", { sticky: true });
      updateToast(id, "正在处理 12/284…");
      expect(received).toHaveLength(2);
      expect(received[1].id).toBe(id);
      expect(received[1].text).toBe("正在处理 12/284…");
      // 更新后回到普通提示，可以自动消失
      expect(received[1].sticky).toBeFalsy();
    });

    it("dismissToast 用 dismissed 标记通知宿主移除", () => {
      const received: ToastMessage[] = [];
      onToast((m) => received.push(m));
      const id = toast("正在处理…", "info", { sticky: true });
      dismissToast(id);
      expect(received[1]).toMatchObject({ id, dismissed: true });
    });
  });
});
