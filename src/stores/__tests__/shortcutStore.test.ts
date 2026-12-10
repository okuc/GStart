import { describe, it, expect, beforeEach, vi } from "vitest";
import { useShortcutStore } from "../shortcutStore";
import { invoke } from "@tauri-apps/api/core";

const mockShortcuts = [
  {
    id: "sc-1", name: "Chrome", target: "C:\\chrome.exe",
    shortcutType: "application" as const, groupId: "grp-1", runType: "normal" as const,
    sortOrder: 0, useCount: 5, createdAt: 1000,
  },
  {
    id: "sc-2", name: "VS Code", target: "C:\\code.exe",
    shortcutType: "application" as const, groupId: "grp-1", runType: "normal" as const,
    sortOrder: 1, useCount: 3, createdAt: 2000,
  },
  {
    id: "sc-3", name: "GitHub", target: "https://github.com",
    shortcutType: "url" as const, groupId: "grp-3", runType: "normal" as const,
    sortOrder: 0, useCount: 10, createdAt: 3000,
  },
];

describe("shortcutStore", () => {
  beforeEach(() => {
    useShortcutStore.setState({ shortcuts: [], searchResults: [], searchQuery: "", viewMode: "list" });
    vi.clearAllMocks();
  });

  describe("loadShortcuts", () => {
    it("按分组加载快捷方式", async () => {
      vi.mocked(invoke).mockResolvedValue(mockShortcuts.filter((s) => s.groupId === "grp-1"));
      await useShortcutStore.getState().loadShortcuts("grp-1");
      expect(useShortcutStore.getState().shortcuts).toHaveLength(2);
    });

    it("加载失败时清空列表", async () => {
      vi.mocked(invoke).mockRejectedValue(new Error("fail"));
      await useShortcutStore.getState().loadShortcuts("grp-1");
      expect(useShortcutStore.getState().shortcuts).toEqual([]);
    });
  });

  describe("addShortcut", () => {
    it("创建快捷方式并更新本地状态", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useShortcutStore.setState({ shortcuts: [] });
      await useShortcutStore.getState().addShortcut({
        name: "Test", target: "C:\\test.exe",
        shortcutType: "application", groupId: "grp-1", runType: "normal",
      });
      expect(useShortcutStore.getState().shortcuts).toHaveLength(1);
      expect(useShortcutStore.getState().shortcuts[0].name).toBe("Test");
      expect(invoke).toHaveBeenCalledWith("create_shortcut", expect.objectContaining({
        shortcut: expect.objectContaining({ name: "Test" }),
      }));
    });

    it("自动生成ID和默认值", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      await useShortcutStore.getState().addShortcut({
        name: "Test", target: "C:\\test.exe",
        shortcutType: "application", groupId: "grp-1", runType: "normal",
      });
      const sc = useShortcutStore.getState().shortcuts[0];
      expect(sc.id).toBeTruthy();
      expect(sc.useCount).toBe(0);
      expect(sc.createdAt).toBeGreaterThan(0);
    });
  });

  describe("updateShortcut", () => {
    it("更新已有快捷方式", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useShortcutStore.setState({ shortcuts: [...mockShortcuts] });
      await useShortcutStore.getState().updateShortcut("sc-1", { name: "Chrome Updated" });
      expect(useShortcutStore.getState().shortcuts[0].name).toBe("Chrome Updated");
    });

    it("不存在的快捷方式不做操作", async () => {
      useShortcutStore.setState({ shortcuts: [...mockShortcuts] });
      await useShortcutStore.getState().updateShortcut("nonexistent", { name: "test" });
      expect(invoke).not.toHaveBeenCalled();
    });
  });

  describe("deleteShortcut", () => {
    it("删除快捷方式", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useShortcutStore.setState({ shortcuts: [...mockShortcuts] });
      await useShortcutStore.getState().deleteShortcut("sc-1");
      expect(useShortcutStore.getState().shortcuts).toHaveLength(2);
      expect(useShortcutStore.getState().shortcuts.find((s) => s.id === "sc-1")).toBeUndefined();
    });
  });

  describe("deleteShortcuts", () => {
    it("批量删除后本地列表同步移除", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useShortcutStore.setState({ shortcuts: [...mockShortcuts] });
      await useShortcutStore.getState().deleteShortcuts(["sc-1", "sc-2"]);
      expect(useShortcutStore.getState().shortcuts.map((s) => s.id)).toEqual(["sc-3"]);
      expect(invoke).toHaveBeenCalledTimes(2);
    });

    it("后端失败时回滚列表", async () => {
      vi.mocked(invoke).mockRejectedValue(new Error("fail"));
      useShortcutStore.setState({ shortcuts: [...mockShortcuts] });
      await useShortcutStore.getState().deleteShortcuts(["sc-1"]);
      expect(useShortcutStore.getState().shortcuts).toHaveLength(3);
    });
  });

  describe("launchShortcut", () => {
    it("调用后端启动并更新使用统计", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useShortcutStore.setState({ shortcuts: [...mockShortcuts] });
      await useShortcutStore.getState().launchShortcut("sc-1");
      expect(invoke).toHaveBeenCalledWith("launch_shortcut", { id: "sc-1", runType: undefined });
      const sc = useShortcutStore.getState().shortcuts[0];
      expect(sc.lastUsed).toBeGreaterThan(0);
    });
  });

  describe("searchShortcuts", () => {
    it("搜索并保存结果", async () => {
      vi.mocked(invoke).mockResolvedValue([mockShortcuts[0]]);
      await useShortcutStore.getState().searchShortcuts("Chrome");
      expect(useShortcutStore.getState().searchResults).toHaveLength(1);
      expect(invoke).toHaveBeenCalledWith("search_shortcuts", { query: "Chrome" });
    });

    it("搜索失败时清空结果", async () => {
      vi.mocked(invoke).mockRejectedValue(new Error("fail"));
      await useShortcutStore.getState().searchShortcuts("test");
      expect(useShortcutStore.getState().searchResults).toEqual([]);
    });
  });

  describe("setViewMode", () => {
    it("切换视图模式", () => {
      useShortcutStore.getState().setViewMode("list");
      expect(useShortcutStore.getState().viewMode).toBe("list");
    });
  });

  describe("moveShortcut", () => {
    it("跨分组移动快捷方式并重排两侧顺序", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useShortcutStore.setState({ shortcuts: [...mockShortcuts], searchResults: [], searchQuery: "", viewMode: "list" });

      await useShortcutStore.getState().moveShortcut("sc-2", "grp-3", 0);

      const shortcuts = useShortcutStore.getState().shortcuts;
      const moved = shortcuts.find((s) => s.id === "sc-2");
      expect(moved?.groupId).toBe("grp-3");
      expect(moved?.sortOrder).toBe(0);
      expect(shortcuts.find((s) => s.id === "sc-1")?.sortOrder).toBe(0);
      expect(shortcuts.find((s) => s.id === "sc-3")?.sortOrder).toBe(1);
    });

    it("同组内向下拖动只调整顺序，不产生重复条目", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      const items = [
        { ...mockShortcuts[0], id: "a", sortOrder: 0 },
        { ...mockShortcuts[0], id: "b", sortOrder: 1 },
        { ...mockShortcuts[0], id: "c", sortOrder: 2 },
      ];
      useShortcutStore.setState({ shortcuts: items, searchResults: [], searchQuery: "", viewMode: "list" });

      // 拖到列表末尾（DOM 里含自身共 3 项，落点 index=3）
      await useShortcutStore.getState().moveShortcut("a", "grp-1", 3);

      const shortcuts = useShortcutStore.getState().shortcuts;
      expect(shortcuts).toHaveLength(3);
      expect(
        [...shortcuts].sort((x, y) => x.sortOrder - y.sortOrder).map((s) => s.id),
      ).toEqual(["b", "c", "a"]);
    });

    it("同组内向上拖动插到首位", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      const items = [
        { ...mockShortcuts[0], id: "a", sortOrder: 0 },
        { ...mockShortcuts[0], id: "b", sortOrder: 1 },
        { ...mockShortcuts[0], id: "c", sortOrder: 2 },
      ];
      useShortcutStore.setState({ shortcuts: items, searchResults: [], searchQuery: "", viewMode: "list" });

      await useShortcutStore.getState().moveShortcut("c", "grp-1", 0);

      const shortcuts = useShortcutStore.getState().shortcuts;
      expect(shortcuts).toHaveLength(3);
      expect(
        [...shortcuts].sort((x, y) => x.sortOrder - y.sortOrder).map((s) => s.id),
      ).toEqual(["c", "a", "b"]);
    });
  });

  describe("setSearchQuery", () => {
    it("设置搜索关键词", () => {
      useShortcutStore.getState().setSearchQuery("test");
      expect(useShortcutStore.getState().searchQuery).toBe("test");
    });
  });
});
