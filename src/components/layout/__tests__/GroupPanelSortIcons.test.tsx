/**
 * 守卫：排序方式用三个图标按钮呈现，hover 用 title 显示文字，点击切换排序。
 * 原先是 96px 宽的 <select> 文字下拉，占工具栏空间；改为与视图切换器同款图标按钮。
 */
import { describe, expect, it, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";

const h = vi.hoisted(() => ({
  setSortMode: vi.fn(),
  sortMode: "manual" as "manual" | "usage" | "name",
}));

const makeGroup = (id: string, name: string, sortOrder: number) => ({
  id, name, groupType: "application", sortOrder,
  isExpanded: false, isLocked: false, createdAt: 0,
});
const GROUPS = [makeGroup("g1", "分组一", 0)];
const EMPTY_SHORTCUTS: any[] = [];
const TABS = [{ id: "apps", name: "应用", type: "application", icon: "i:pin" }];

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
    tabViewMode: "text", setTabViewMode: vi.fn(),
    sortMode: h.sortMode, setSortMode: h.setSortMode,
    activeTabId: "apps", setActiveTabId: vi.fn(),
  }),
}));

import GroupPanel from "../GroupPanel";

describe("GroupPanel 排序方式图标按钮", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.sortMode = "manual";
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "get_all_shortcuts") return [];
      if (cmd === "get_plugin_enabled") return {};
      return null;
    });
    groupState = {
      groups: GROUPS,
      loadGroups: vi.fn(), addGroup: vi.fn(), deleteGroup: vi.fn(),
      updateGroup: vi.fn(), reorderGroups: vi.fn(),
      unlockedGroups: [], lockGroup: vi.fn(), activeGroupId: "g1",
      setActiveGroup: vi.fn(),
    };
  });

  it("三个排序方式渲染为图标按钮，hover 文字用 title 呈现", async () => {
    render(<GroupPanel />);
    await waitFor(() => {
      expect(document.querySelector(".sort-mode-switcher")).toBeTruthy();
    });
    // 不再有文字下拉
    expect(document.querySelector(".sort-select")).toBeNull();
    // 三个按钮各带 tooltip + aria-label
    for (const label of ["手动排序", "按使用频率", "按名称"]) {
      const btn = screen.getByTitle(label);
      expect(btn.tagName).toBe("BUTTON");
      expect(btn.getAttribute("aria-label")).toBe(label);
      expect(btn.querySelector("svg")).toBeTruthy();
    }
    // 当前排序方式高亮
    expect(screen.getByTitle("手动排序").classList.contains("active")).toBe(true);
  });

  it("点击图标按钮切换排序方式", async () => {
    render(<GroupPanel />);
    await waitFor(() => expect(document.querySelector(".sort-mode-switcher")).toBeTruthy());
    fireEvent.click(screen.getByTitle("按使用频率"));
    expect(h.setSortMode).toHaveBeenCalledWith("usage");
    fireEvent.click(screen.getByTitle("按名称"));
    expect(h.setSortMode).toHaveBeenCalledWith("name");
  });
});
