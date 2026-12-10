import { describe, it, expect, beforeEach, vi } from "vitest";
import { toast, notifyError, onToast, __resetToastBus, type ToastMessage } from "../toast";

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

  it("__resetToastBus 清空订阅者（避免用例互相干扰）", () => {
    const spy = vi.fn();
    onToast(spy);
    __resetToastBus();
    toast("after reset");
    expect(spy).not.toHaveBeenCalled();
  });
});
