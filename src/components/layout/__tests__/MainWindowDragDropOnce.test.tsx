/**
 * 回归守卫：从外部往面板拖一个文件，只能新增一条快捷方式。
 *
 * 事故：drop 监听 useEffect 依赖 activeGroupId，而该值启动时会从 null
 * 变成首个分组 id，导致监听反复注销/重注册。onDragDropEvent 是异步注册的，
 * 若在 await 期间 effect 已重跑，卸载时 unlistenFn 还是 null，旧监听没被注销
 * 就成了"僵尸监听"——两个监听并存，一次 drop 触发两次 addShortcut。
 *
 * 修复：落点改从 ref 读取，effect 不再依赖 activeGroupId；并用 disposed
 * 标志兜住异步注册期间的卸载竞态。本测试精确复现该时序。
 */
import { render, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  dropHandlers: [] as Array<(e: unknown) => void>,
  unlistenCalls: 0,
  addShortcut: vi.fn(),
  loadShortcuts: vi.fn(),
  activeGroupId: null as string | null,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(() => Promise.resolve(null)),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    show: vi.fn(), hide: vi.fn(), setFocus: vi.fn(),
    isVisible: () => Promise.resolve(true),
    onFocusChanged: () => Promise.resolve(() => {}),
    onCloseRequested: () => Promise.resolve(() => {}),
  }),
}));

// onDragDropEvent 异步返回 unlisten；记录每个注册的 handler 与注销次数
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (cb: (e: unknown) => void) => {
      h.dropHandlers.push(cb);
      const index = h.dropHandlers.length - 1;
      return Promise.resolve(() => {
        h.unlistenCalls++;
        h.dropHandlers[index] = () => {}; // 注销后 handler 置空，模拟真实行为
      });
    },
  }),
}));

vi.mock("../GroupPanel", () => ({ default: () => null }));
vi.mock("../TitleBar", () => ({ default: () => null }));
vi.mock("../../common/ToastHost", () => ({ default: () => null }));

vi.mock("../../../stores/configStore", () => ({
  useConfigStore: () => ({
    dockPosition: "right", autoHide: false, hideDelay: 300, uiScale: 1,
  }),
}));
vi.mock("../../../stores/groupStore", () => ({
  useGroupStore: () => ({ activeGroupId: h.activeGroupId }),
}));
vi.mock("../../../stores/shortcutStore", () => ({
  useShortcutStore: () => ({ addShortcut: h.addShortcut, loadShortcuts: h.loadShortcuts }),
}));

import MainWindow from "../MainWindow";

const dropEvent = (path: string) => ({
  payload: {
    type: "drop",
    paths: [path],
    position: { x: 0, y: 0 },
  },
});

describe("MainWindow 外部拖放只添加一次", () => {
  beforeEach(() => {
    h.dropHandlers.length = 0;
    h.unlistenCalls = 0;
    h.addShortcut.mockReset();
    h.addShortcut.mockResolvedValue(undefined);
    h.loadShortcuts.mockReset();
    h.loadShortcuts.mockResolvedValue(undefined);
    h.activeGroupId = null;
  });

  it("activeGroupId 从 null 变化后，仍只有一个有效 drop 监听", async () => {
    // jsdom 无 elementFromPoint，返回 null 让落点走 activeGroupIdRef 兜底
    document.elementFromPoint = vi.fn(() => null);
    // 初次渲染：activeGroupId=null，异步注册开始
    const { rerender } = render(<MainWindow />);
    await act(async () => { await Promise.resolve(); });
    expect(h.dropHandlers.length).toBe(1);

    // 模拟启动后分组加载：activeGroupId 变成首个分组，触发重渲染。
    // 修复前这里会让 effect 重跑并因竞态残留两个监听；修复后 effect 不依赖该值。
    h.activeGroupId = "group-1";
    rerender(<MainWindow />);
    await act(async () => { await Promise.resolve(); });

    const live = h.dropHandlers.filter((fn) => fn.toString() !== "() => {}");
    expect(live.length, "应始终只有一个有效 drop 监听").toBe(1);
    expect(h.unlistenCalls, "activeGroupId 变化不应反复注销监听").toBe(0);

    // 一次 drop 只应添加一条
    await act(async () => {
      live[0](dropEvent("D:\\Program Files\\SomeApp\\app.exe"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(h.addShortcut).toHaveBeenCalledTimes(1);
    expect(h.addShortcut.mock.calls[0][0]).toMatchObject({
      target: "D:\\Program Files\\SomeApp\\app.exe",
      groupId: "group-1",
    });
  });

  it("卸载时注销监听（异步注册完成的正常路径）", async () => {
    const { unmount } = render(<MainWindow />);
    await act(async () => { await Promise.resolve(); });
    expect(h.dropHandlers.length).toBe(1);
    unmount();
    expect(h.unlistenCalls).toBe(1);
  });
});
