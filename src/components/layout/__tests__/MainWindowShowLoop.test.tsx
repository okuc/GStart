/**
 * 回归守卫：`show-window` 事件不能反过来再触发 `show_main_window`。
 *
 * 1.4.15 的事故：后端 `show()` 每次都 emit `show-window`，前端监听里又调
 * `showWindow()` → `invoke("show_main_window")` → 后端再 emit…… 形成闭环，
 * 实测以 60fps（每分钟 3600 次）连刷 19 分钟。后果是托盘菜单一弹出就被
 * `SetForegroundWindow` 夺焦消失、点 X 后 16ms 被 show 回来、整机像死机。
 *
 * 现在两侧都切断了：后端只在「隐藏→可见」时广播一次，前端收到后只复位 UI。
 * 这个测试盯住前端那一半。
 */
import { render, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  listeners: {} as Record<string, (payload?: unknown) => void>,
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invokeMock }));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, cb: (payload?: unknown) => void) => {
    h.listeners[name] = cb;
    return Promise.resolve(() => {});
  },
  emit: vi.fn(),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    show: vi.fn(),
    hide: vi.fn(),
    setFocus: vi.fn(),
    isVisible: () => Promise.resolve(true),
    onFocusChanged: () => Promise.resolve(() => {}),
    onCloseRequested: () => Promise.resolve(() => {}),
  }),
}));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: () => Promise.resolve(() => {}) }),
}));

// MainWindow 只负责窗口行为，子组件全部留空
vi.mock("../GroupPanel", () => ({ default: () => null }));
vi.mock("../TitleBar", () => ({ default: () => null }));
vi.mock("../../common/ToastHost", () => ({ default: () => null }));

vi.mock("../../../stores/configStore", () => ({
  useConfigStore: () => ({
    dockPosition: "right",
    // 关掉自动隐藏：本用例只关心事件环路，不想让 150ms 轮询插手
    autoHide: false,
    hideDelay: 300,
    uiScale: 1,
  }),
}));

vi.mock("../../../stores/groupStore", () => ({
  useGroupStore: () => ({ activeGroupId: null }),
}));

vi.mock("../../../stores/shortcutStore", () => ({
  useShortcutStore: () => ({
    addShortcut: vi.fn(),
    loadShortcuts: vi.fn(),
  }),
}));

import MainWindow from "../MainWindow";

describe("MainWindow 窗口事件", () => {
  beforeEach(() => {
    h.invokeMock.mockReset();
    h.invokeMock.mockResolvedValue(null);
    for (const k of Object.keys(h.listeners)) delete h.listeners[k];
  });

  it("收到 show-window 时只复位界面，不再回头调用 show_main_window", async () => {
    render(<MainWindow />);

    // 等 effect 里的 listen() 注册完成
    await act(async () => {
      await Promise.resolve();
    });

    const handler = h.listeners["show-window"];
    expect(handler, "应注册 show-window 监听").toBeTypeOf("function");

    h.invokeMock.mockClear();
    await act(async () => {
      handler();
    });

    const calledWithShow = h.invokeMock.mock.calls.some((c) => c[0] === "show_main_window");
    expect(calledWithShow, "show-window 里不能再 invoke(show_main_window)，否则会 60fps 自激").toBe(
      false,
    );
  });
});
