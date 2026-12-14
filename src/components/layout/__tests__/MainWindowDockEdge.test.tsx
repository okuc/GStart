/**
 * 回归守卫：双屏下「贴边唤起」不能因为坐标相减出负数而误触发。
 *
 * 事故（2026-12-14）：主屏 0~1920 停着窗口、actualEdge=right，鼠标移到副屏 x≈2500。
 * 后端 get_window_state 报的 monitor_* 是「窗口所在屏」（主屏），cursor_x 是全局坐标，
 * 于是 d.right = 1920 - 2500 = -580，而原判定 `d.right <= 2` 对负数恒成立 →
 * 窗口被误唤起；显示后光标不在窗口矩形内 → 自动隐藏 → 又误判唤起，每秒一次自激，
 * 每次 show 都 SetForegroundWindow，托盘菜单弹出即被顶掉。
 *
 * 修复后 isCursorAtDockEdge 加两道闸：光标必须在窗口所在屏内、距离必须在 [0, edge]。
 */
import { describe, it, expect, vi } from "vitest";

const h = vi.hoisted(() => ({}));
void h;

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})), emit: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    show: vi.fn(), hide: vi.fn(), setFocus: vi.fn(),
    isVisible: () => Promise.resolve(true),
    onFocusChanged: () => Promise.resolve(() => {}),
    onCloseRequested: () => Promise.resolve(() => {}),
  }),
}));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: () => Promise.resolve(() => {}) }) }));
vi.mock("../GroupPanel", () => ({ default: () => null }));
vi.mock("../TitleBar", () => ({ default: () => null }));
vi.mock("../../common/ToastHost", () => ({ default: () => null }));
vi.mock("../../../stores/configStore", () => ({
  useConfigStore: () => ({ dockPosition: "right", autoHide: false, hideDelay: 300, uiScale: 1 }),
}));
vi.mock("../../../stores/groupStore", () => ({ useGroupStore: () => ({ activeGroupId: null }) }));
vi.mock("../../../stores/shortcutStore", () => ({
  useShortcutStore: () => ({ addShortcut: vi.fn(), loadShortcuts: vi.fn() }),
}));

import { isCursorAtDockEdge, type WindowState } from "../MainWindow";

function state(over: Partial<WindowState> = {}): WindowState {
  return {
    visible: false,
    cursor_x: 0, cursor_y: 0,
    x: 1620, y: 0, width: 300, height: 600,
    monitor_x: 0, monitor_y: 0, monitor_width: 1920, monitor_height: 1080,
    ...over,
  };
}

describe("isCursorAtDockEdge 双屏贴边判定", () => {
  it("窗口停主屏右缘、鼠标在副屏时不得唤起（距离算成负数也不算贴边）", () => {
    // d.right = 1920 - 2500 = -580，旧的 `<= 2` 会误判
    expect(isCursorAtDockEdge(state({ cursor_x: 2500, cursor_y: 500 }), "right")).toBe(false);
  });

  it("窗口停主屏右缘、鼠标跨到左侧负坐标屏时不得唤起", () => {
    // 双屏副屏在主屏左侧时坐标为负，d.right 会变成远大于 edge 的正数，同样不该唤起
    expect(isCursorAtDockEdge(state({ cursor_x: -100, cursor_y: 500 }), "right")).toBe(false);
  });

  it("鼠标真在主屏右边缘（窗口所在屏内）时应唤起", () => {
    expect(isCursorAtDockEdge(state({ cursor_x: 1918, cursor_y: 500 }), "right")).toBe(true);
  });

  it("恰好贴边 d=0 应唤起，稍远 d>edge 不唤起", () => {
    expect(isCursorAtDockEdge(state({ cursor_x: 1920, cursor_y: 500 }), "right")).toBe(true);
    expect(isCursorAtDockEdge(state({ cursor_x: 1915, cursor_y: 500 }), "right")).toBe(false);
  });

  it("窗口停在副屏（monitor_x 有偏移）时，只在副屏边缘唤起，鼠标回主屏不唤起", () => {
    const onSecond = { monitor_x: 1920, monitor_width: 1920 };
    expect(isCursorAtDockEdge(state({ ...onSecond, cursor_x: 3838, cursor_y: 500 }), "right")).toBe(true);
    expect(isCursorAtDockEdge(state({ ...onSecond, cursor_x: 100, cursor_y: 500 }), "right")).toBe(false);
  });

  it("光标纵向落在窗口所在屏之外时不唤起（上下同理）", () => {
    // 副屏高度更大、位置更高时，主屏上方 y 为负
    expect(isCursorAtDockEdge(state({ cursor_x: 1918, cursor_y: -50 }), "right")).toBe(false);
  });

  it("上下停靠边同样受 inMonitor 约束", () => {
    expect(isCursorAtDockEdge(state({ cursor_x: 500, cursor_y: 2 }), "top")).toBe(true);
    expect(isCursorAtDockEdge(state({ cursor_x: 500, cursor_y: -50 }), "top")).toBe(false);
    expect(isCursorAtDockEdge(state({ cursor_x: 500, cursor_y: 1078 }), "bottom")).toBe(true);
    expect(isCursorAtDockEdge(state({ cursor_x: 500, cursor_y: 1500 }), "bottom")).toBe(false);
  });
});
