import { describe, expect, it, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("../../../stores/tabStore", () => ({
  useTabStore: () => ({
    tabs: [{ id: "apps", name: "应用", type: "application", icon: "i:pin" }],
    loadTabs: vi.fn(), addTab: vi.fn(), updateTab: vi.fn(), deleteTab: vi.fn(),
  }),
}));
vi.mock("../../../stores/groupStore", () => ({
  useGroupStore: () => ({
    groups: [], loadGroups: vi.fn(), addGroup: vi.fn(), deleteGroup: vi.fn(),
    updateGroup: vi.fn(), setActiveGroup: vi.fn(), reorderGroups: vi.fn(),
    unlockedGroups: [], lockGroup: vi.fn(), activeGroupId: null,
  }),
}));
vi.mock("../../../stores/shortcutStore", () => ({
  useShortcutStore: () => ({
    shortcuts: [], viewMode: "large", setViewMode: vi.fn(), loadShortcuts: vi.fn(),
    addShortcut: vi.fn(), moveShortcut: vi.fn(), deleteShortcuts: vi.fn(),
    searchQuery: "", setSearchQuery: vi.fn(), searchShortcuts: vi.fn(), searchResults: [],
  }),
}));
vi.mock("../../../stores/configStore", () => ({
  useConfigStore: () => ({
    tabViewMode: "text", setTabViewMode: vi.fn(), sortMode: "manual", setSortMode: vi.fn(),
    activeTabId: "apps", setActiveTabId: vi.fn(),
  }),
}));

import GroupPanel from "../GroupPanel";

describe("GroupPanel 功能菜单", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 故意给异常窗口尺寸：旧实现会算出负的 left，子菜单飞出窗口
    Object.defineProperty(window, "innerWidth", { value: 0, writable: true });
    Object.defineProperty(window, "innerHeight", { value: 0, writable: true });
  });

  it("点导入/导出后子菜单出现在按钮容器里，且完全不依赖窗口尺寸", async () => {
    render(<GroupPanel />);
    fireEvent.click(screen.getByTitle("菜单"));
    fireEvent.click(screen.getByText("导入 / 导出"));

    await waitFor(() => {
      const sub = document.body.querySelector(".popup-submenu");
      expect(sub).toBeTruthy();
      // 作为主菜单的兄弟节点放在按钮容器里（不再用 portal + 算出来的坐标）
      expect(sub?.parentElement?.classList.contains("menu-wrapper")).toBe(true);
      expect((sub as HTMLElement).style.left).toBe("");
      expect((sub as HTMLElement).style.bottom).toBe("");
    });

    // 子菜单展开时主菜单保持原位：既不加位移 class，也没有 inline right
    const main = document.querySelector(".popup-menu") as HTMLElement;
    expect(main.className).toBe("popup-menu");
    expect(main.style.right).toBe("");
    expect(screen.getByText("从音速启动导入")).toBeInTheDocument();
  });

  it("再点一次收起子菜单，主菜单回到原位", async () => {
    render(<GroupPanel />);
    fireEvent.click(screen.getByTitle("菜单"));
    fireEvent.click(screen.getByText("导入 / 导出"));
    expect(document.querySelector(".popup-submenu")).toBeTruthy();

    fireEvent.click(screen.getByText("导入 / 导出"));
    expect(document.querySelector(".popup-submenu")).toBeNull();
    expect(document.querySelector(".popup-menu")).toBeTruthy();
  });

  it("鼠标悬停一级项即自动展开对应子菜单，无需点击", async () => {
    render(<GroupPanel />);
    fireEvent.click(screen.getByTitle("菜单"));
    // 只 hover，不点击
    fireEvent.mouseEnter(screen.getByText("系统工具"));
    await waitFor(() => {
      expect(screen.getByText("锁定屏幕")).toBeInTheDocument();
      expect((document.querySelector(".popup-menu") as HTMLElement).className).toBe("popup-menu");
    });
  });
});
