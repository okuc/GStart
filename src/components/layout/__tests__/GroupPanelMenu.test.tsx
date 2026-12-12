import { describe, expect, it, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";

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

  it("悬停已经展开时再点同一项不会把子菜单收掉", async () => {
    render(<GroupPanel />);
    fireEvent.click(screen.getByTitle("菜单"));
    fireEvent.mouseEnter(screen.getByText("导入 / 导出"));
    expect(document.querySelector(".popup-submenu")).toBeTruthy();

    fireEvent.click(screen.getByText("导入 / 导出"));
    expect(document.querySelector(".popup-submenu")).toBeTruthy();
    expect(document.querySelector(".popup-menu")).toBeTruthy();
  });

  it("移到没有子菜单的项上，二级菜单自动收起", async () => {
    render(<GroupPanel />);
    fireEvent.click(screen.getByTitle("菜单"));
    fireEvent.mouseEnter(screen.getByText("导入 / 导出"));
    expect(document.querySelector(".popup-submenu")).toBeTruthy();

    fireEvent.mouseOver(screen.getByText("皮肤管理"));
    await waitFor(() => expect(document.querySelector(".popup-submenu")).toBeNull());

    // 主菜单本身还开着，只是子菜单收起了
    expect(document.querySelector(".popup-menu")).toBeTruthy();
  });

  it("从导入/导出直接移到系统工具时，子菜单切换而不残留两个", async () => {
    render(<GroupPanel />);
    fireEvent.click(screen.getByTitle("菜单"));
    fireEvent.mouseEnter(screen.getByText("导入 / 导出"));
    fireEvent.mouseEnter(screen.getByText("系统工具"));

    await waitFor(() => expect(screen.getByText("锁定屏幕")).toBeInTheDocument());
    expect(document.querySelectorAll(".popup-submenu")).toHaveLength(1);
    expect(screen.queryByText("从音速启动导入")).toBeNull();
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

  it("点缓存图标会调用后端重新提取全部图标", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "refresh_all_icons") {
        return { total: 3, updated: 2, failed: 1, skipped: 0 };
      }
      return null;
    });

    render(<GroupPanel />);
    fireEvent.click(screen.getByTitle("菜单"));
    fireEvent.click(screen.getByText("缓存图标"));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("refresh_all_icons");
    });
  });
});
