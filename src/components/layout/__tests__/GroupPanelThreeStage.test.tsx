import { describe, expect, it, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";

const makeGroup = (id: string, name: string, sortOrder: number) => ({
  id, name, groupType: "application", sortOrder,
  isExpanded: false, isLocked: false, createdAt: 0,
});

const GROUPS = [
  makeGroup("g1", "分组一", 0),
  makeGroup("g2", "分组二", 1),
  makeGroup("g3", "分组三", 2),
  makeGroup("g4", "分组四", 3),
];

// 稳定的空数组引用：组件 useEffect 依赖 [shortcuts]，每次渲染返回新数组会死循环
const EMPTY_SHORTCUTS: any[] = [];
const TABS = [{ id: "apps", name: "应用", type: "application", icon: "i:pin" }];

// 同一可变 store 对象，测试里可直接改 activeGroupId 模拟点击后的展开态
let groupState: any;

vi.mock("../../../stores/groupStore", () => ({
  useGroupStore: (selector?: (s: any) => any) => {
    const state = groupState;
    return selector ? selector(state) : state;
  },
}));
vi.mock("../../../stores/shortcutStore", () => ({
  useShortcutStore: () => ({
    shortcuts: EMPTY_SHORTCUTS, viewMode: "large", setViewMode: vi.fn(), loadShortcuts: vi.fn(),
    addShortcut: vi.fn(), moveShortcut: vi.fn(), deleteShortcuts: vi.fn(),
    searchQuery: "", setSearchQuery: vi.fn(), searchShortcuts: vi.fn(), searchResults: [],
  }),
}));
vi.mock("../../../stores/tabStore", () => ({
  useTabStore: () => ({
    tabs: TABS,
    loadTabs: vi.fn(), addTab: vi.fn(), updateTab: vi.fn(), deleteTab: vi.fn(),
  }),
}));
vi.mock("../../../stores/configStore", () => ({
  useConfigStore: () => ({
    tabViewMode: "text", setTabViewMode: vi.fn(), sortMode: "manual", setSortMode: vi.fn(),
    activeTabId: "apps", setActiveTabId: vi.fn(),
  }),
}));

import GroupPanel from "../GroupPanel";

describe("GroupPanel 三段式分组布局", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // get_all_shortcuts 需要返回数组；其余命令沿用 setup 的 null 默认
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "get_all_shortcuts") return [];
      if (cmd === "get_plugin_enabled") return {};
      return null;
    });
    groupState = {
      groups: GROUPS,
      loadGroups: vi.fn(), addGroup: vi.fn(), deleteGroup: vi.fn(),
      updateGroup: vi.fn(), reorderGroups: vi.fn(),
      unlockedGroups: [], lockGroup: vi.fn(), activeGroupId: "g2",
      // 保持纯函数：点击时组件内部 setExpandedGroupId 已驱动拆分，
      // 若在这里改 activeGroupId 会和 useEffect 形成重渲染循环（OOM）
      setActiveGroup: vi.fn(),
    };
  });

  it("展开第二个分组时：上方两个标题、下方两个标题，中间是该组内容", async () => {
    render(<GroupPanel />);

    await waitFor(() => {
      expect(document.querySelectorAll(".group-tab")).toHaveLength(4);
    });

    // activeGroupId = g2 → 展开 g2
    await waitFor(() => {
      expect(document.querySelector(".group-content-stage")).toBeTruthy();
    });

    const top = document.querySelector(".group-tab-strip-top")!;
    const bottom = document.querySelector(".group-tab-strip-bottom")!;
    const stage = document.querySelector(".group-content-stage")!;

    expect(Array.from(top.querySelectorAll(".group-tab-name")).map((n) => n.textContent))
      .toEqual(["分组一", "分组二"]);
    expect(Array.from(bottom.querySelectorAll(".group-tab-name")).map((n) => n.textContent))
      .toEqual(["分组三", "分组四"]);
    expect(stage.getAttribute("data-group-id")).toBe("g2");

    // 展开的那个标题高亮
    expect(top.querySelectorAll(".group-tab.expanded")).toHaveLength(1);
    expect(top.querySelector(".group-tab.expanded .group-tab-name")!.textContent).toBe("分组二");
  });

  it("点第三个分组后：上三个标题、下一个标题，内容切到第三组", async () => {
    render(<GroupPanel />);
    await waitFor(() => expect(document.querySelectorAll(".group-tab")).toHaveLength(4));

    fireEvent.click(screen.getByText("分组三"));

    await waitFor(() => {
      expect(document.querySelector(".group-content-stage")!.getAttribute("data-group-id")).toBe("g3");
    });
    const top = document.querySelector(".group-tab-strip-top")!;
    const bottom = document.querySelector(".group-tab-strip-bottom")!;
    expect(top.querySelectorAll(".group-tab")).toHaveLength(3);
    expect(Array.from(bottom.querySelectorAll(".group-tab-name")).map((n) => n.textContent))
      .toEqual(["分组四"]);
  });

  it("展开最后一个分组时没有下方标题条", async () => {
    groupState.activeGroupId = "g4";
    render(<GroupPanel />);
    await waitFor(() => expect(document.querySelector(".group-content-stage")).toBeTruthy());

    expect(document.querySelector(".group-tab-strip-top")!.querySelectorAll(".group-tab")).toHaveLength(4);
    expect(document.querySelector(".group-tab-strip-bottom")).toBeNull();
  });
});
