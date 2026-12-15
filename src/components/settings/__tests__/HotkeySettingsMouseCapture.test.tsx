/**
 * 回归守卫：鼠标热键录制必须走后端 WH_MOUSE_LL 钩子，而非绑在输入框上的 DOM 事件。
 *
 * 事故：录制时把 onMouseDown 绑在 autoFocus 输入框上，且 onBlur 空值即取消。
 * WebView2 里侧键/X1/X2 的 DOM 事件被前进/后退导航吞掉收不到，指针离开输入框
 * 按中键也没反应，焦点一变录制状态就消失——表现为"只能手工输入，操作录不到"。
 *
 * 修复：点录制 → 启动后端捕获 + 监听 mouse-combo-captured；收到组合即写入并退出；
 * Esc 取消；失焦不再自动取消。本测试锁定这条链路。
 */
import { render, act, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  invoke: vi.fn((cmd: string) => Promise.resolve(null)),
  captureHandlers: [] as Array<(e: { payload: string }) => void>,
  listenCalls: [] as string[],
  updateHotkey: vi.fn(() => Promise.resolve()),
  hotkeys: [
    {
      id: "hk-1", name: "测试", keyCombination: "", actionType: "toggle_window" as const,
      enabled: true, triggerType: "mouse" as const,
    },
  ],
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, cb: (e: { payload: string }) => void) => {
    h.listenCalls.push(name);
    h.captureHandlers.push(cb);
    return Promise.resolve(() => {
      const i = h.captureHandlers.indexOf(cb);
      if (i >= 0) h.captureHandlers.splice(i, 1);
    });
  },
}));

vi.mock("../../../stores/hotkeyStore", () => ({
  useHotkeyStore: () => ({
    hotkeys: h.hotkeys,
    addHotkey: vi.fn(),
    updateHotkey: h.updateHotkey,
    deleteHotkey: vi.fn(),
  }),
  getConflictingHotkeyIds: () => new Set(),
}));
vi.mock("../../../stores/shortcutStore", () => ({
  useShortcutStore: () => ({ shortcuts: [] }),
}));

import HotkeySettings from "../HotkeySettings";

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)));

describe("HotkeySettings 鼠标录制", () => {
  beforeEach(() => {
    h.invoke.mockClear();
    h.updateHotkey.mockClear();
    h.captureHandlers.length = 0;
    h.listenCalls.length = 0;
  });

  it("点录制会启动后端捕获并监听组合事件，收到组合后写入并退出", async () => {
    const { getByText } = render(<HotkeySettings onClose={vi.fn()} />);
    const triggerBtn = document.querySelector(".hotkey-key") as HTMLButtonElement;
    fireEvent.click(triggerBtn);
    await flush();

    // 启动后端捕获 + 监听捕获事件
    expect(h.invoke).toHaveBeenCalledWith("start_mouse_capture");
    expect(h.listenCalls).toContain("mouse-combo-captured");
    expect(getByText(/请按鼠标中键\/侧键/)).toBeTruthy();

    // 后端钩子捕获到 Ctrl+X1，回传前端
    expect(h.captureHandlers).toHaveLength(1);
    await act(async () => {
      h.captureHandlers[0]({ payload: "Ctrl+X1" });
    });

    expect(h.updateHotkey).toHaveBeenCalledWith("hk-1", {
      keyCombination: "Ctrl+X1", triggerType: "mouse",
    });
    // 退出录制：提示消失、监听被注销、后端捕获被停止
    expect(h.captureHandlers).toHaveLength(0);
    expect(h.invoke).toHaveBeenCalledWith("stop_mouse_capture");
  });

  it("Esc 取消录制：注销监听并停止后端捕获，不写入组合", async () => {
    render(<HotkeySettings onClose={vi.fn()} />);
    const triggerBtn = document.querySelector(".hotkey-key") as HTMLButtonElement;
    fireEvent.click(triggerBtn);
    await flush();

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(h.updateHotkey).not.toHaveBeenCalled();
    expect(h.captureHandlers).toHaveLength(0);
    expect(h.invoke).toHaveBeenCalledWith("stop_mouse_capture");
  });
});
