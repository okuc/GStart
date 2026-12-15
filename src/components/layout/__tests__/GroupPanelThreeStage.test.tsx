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

describe("GroupPanel 单列横条分组布局", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
      setActiveGroup: vi.fn(),
    };
  });

  it("四个分组各占一整行横条，按序排列", async () => {
    render(<GroupPanel />);
    await waitFor(() => {
      expect(document.querySelectorAll(".group-item .group-header")).toHaveLength(4);
    });
    const names = Array.from(document.querySelectorAll(".group-header .group-name")).map((n) => n.textContent);
    expect(names).toEqual(["分组一", "分组二", "分组三", "分组四"]);
    // 不再有旧三段式的上下 chip 带
    expect(document.querySelector(".group-tab-strip-top")).toBeNull();
    expect(document.querySelector(".group-tab")).toBeNull();
  });

  it("展开第二个分组：内容跟在其横条下方，前后分组横条都在", async () => {
    render(<GroupPanel />);
    await waitFor(() => {
      expect(document.querySelector(".group-content-stage")).toBeTruthy();
    });
    const items = document.querySelectorAll(".group-item");
    expect(items).toHaveLength(4);
    // 内容插在第二个分组的 group-item 内部
    expect(items[1].querySelector(".group-content-stage")?.getAttribute("data-group-id")).toBe("g2");
    // 其它分组没有展开内容
    expect(items[0].querySelector(".group-content-stage")).toBeNull();
    expect(items[2].querySelector(".group-content-stage")).toBeNull();
    // 展开组带 expanded 高亮
    expect(items[1].className).toContain("expanded");
    // 下方两个分组横条始终在 DOM 中
    expect(items[3].querySelector(".group-header .group-name")?.textContent).toBe("分组四");
  });

  it("点第三个分组后：内容切到第三组，第二组内容消失", async () => {
    render(<GroupPanel />);
    await waitFor(() => expect(document.querySelectorAll(".group-header")).toHaveLength(4));

    fireEvent.click(screen.getByText("分组三"));

    await waitFor(() => {
      const items = document.querySelectorAll(".group-item");
      expect(items[2].querySelector(".group-content-stage")?.getAttribute("data-group-id")).toBe("g3");
      expect(items[1].querySelector(".group-content-stage")).toBeNull();
    });
  });

  it("展开最后一个分组时内容在其下、上方分组仍可见", async () => {
    groupState.activeGroupId = "g4";
    render(<GroupPanel />);
    await waitFor(() => expect(document.querySelector(".group-content-stage")).toBeTruthy());
    const items = document.querySelectorAll(".group-item");
    expect(items).toHaveLength(4);
    expect(items[3].querySelector(".group-content-stage")?.getAttribute("data-group-id")).toBe("g4");
    expect(items[0].querySelector(".group-header .group-name")?.textContent).toBe("分组一");
  });

  it("点靠上的分组展开后，后面的组仍在原位（撑满靠 CSS 完成，不再限高）", async () => {
    render(<GroupPanel />);
    await waitFor(() => expect(document.querySelectorAll(".group-header")).toHaveLength(4));

    fireEvent.click(screen.getByText("分组一"));

    await waitFor(() => {
      const items = document.querySelectorAll(".group-item");
      expect(items[0].querySelector(".group-content-stage")?.getAttribute("data-group-id")).toBe("g1");
    });
    const items = document.querySelectorAll(".group-item");
    expect(items[1].querySelector(".group-header .group-name")?.textContent).toBe("分组二");
    expect(items[3].querySelector(".group-header .group-name")?.textContent).toBe("分组四");
    // 展开组不再套固定高度的内联样式，撑满交给 .expanded 的 flex 规则
    expect((items[0] as HTMLElement).style.maxHeight).toBe("");
  });

  it("展开组内容区里的空白右键也能弹菜单（之前被 closest 判断漏掉）", async () => {
    render(<GroupPanel />);
    await waitFor(() => expect(document.querySelector(".group-content-stage")).toBeTruthy());

    const stage = document.querySelector(".group-content-stage")!;
    const evt = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 120 });
    stage.dispatchEvent(evt);

    expect(evt.defaultPrevented).toBe(true);
    await waitFor(() => expect(document.querySelector(".context-menu")).toBeTruthy());
    expect(document.querySelector(".context-menu")!.textContent).toContain("添加条目");
  });

  it("分组列表空白处右键弹应用菜单，而非浏览器默认菜单", async () => {
    render(<GroupPanel />);
    await waitFor(() => expect(document.querySelectorAll(".group-header")).toHaveLength(4));

    const list = document.querySelector(".group-list")!;
    const evt = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 120 });
    list.dispatchEvent(evt);

    // 默认菜单被拦下
    expect(evt.defaultPrevented).toBe(true);
    // 自定义菜单出现，含常用入口
    await waitFor(() => expect(document.querySelector(".context-menu")).toBeTruthy());
    const menu = document.querySelector(".context-menu")!;
    expect(menu.textContent).toContain("添加条目");
    expect(menu.textContent).toContain("新建分组");
    expect(menu.textContent).toContain("大图标");
    expect(menu.textContent).toContain("从音速启动导入");
    // 定位在视口内
    expect((menu as HTMLElement).style.position).toBe("fixed");
  });

  it("空白菜单里点添加条目会打开添加对话框", async () => {
    render(<GroupPanel />);
    await waitFor(() => expect(document.querySelectorAll(".group-header")).toHaveLength(4));

    fireEvent.contextMenu(document.querySelector(".group-list")!);
    await waitFor(() => expect(document.querySelector(".context-menu")).toBeTruthy());
    fireEvent.click(screen.getByText("添加条目…"));

    expect(screen.getByText("添加快捷方式")).toBeInTheDocument();
    expect(document.querySelector(".context-menu")).toBeNull();
  });

  it("点分组标题右键仍弹分组菜单，不弹空白菜单", async () => {
    render(<GroupPanel />);
    await waitFor(() => expect(document.querySelectorAll(".group-header")).toHaveLength(4));

    fireEvent.contextMenu(screen.getByText("分组二"));

    const menu = document.querySelector(".context-menu")!;
    expect(menu.textContent).toContain("重命名");
    expect(menu.textContent).toContain("删除分组");
    expect(menu.textContent).toContain("背景色");
    expect(menu.textContent).not.toContain("图标大小");
  });

  it("工具栏和分组标题都提供新建条目入口", async () => {
    render(<GroupPanel />);
    await waitFor(() => expect(document.querySelectorAll(".group-header")).toHaveLength(4));

    const toolbarAdd = screen.getByTitle("添加软件 / 网址 / 文件夹 / 文件");
    expect(toolbarAdd).toBeInTheDocument();
    expect(document.querySelectorAll(".group-add-btn")).toHaveLength(4);

    fireEvent.click(toolbarAdd);
    expect(screen.getByText("添加快捷方式")).toBeInTheDocument();
  });
});
