import { describe, it, expect, beforeEach, vi } from "vitest";
import { useGroupStore } from "../groupStore";
import { invoke } from "@tauri-apps/api/core";

const mockGroups = [
  { id: "grp-1", name: "常用软件", groupType: "application" as const, sortOrder: 0, isExpanded: true, isLocked: false, createdAt: 1000 },
  { id: "grp-2", name: "常用文件夹", groupType: "folder" as const, sortOrder: 1, isExpanded: true, isLocked: false, createdAt: 2000 },
  { id: "grp-3", name: "常用网址", groupType: "url" as const, sortOrder: 2, isExpanded: true, isLocked: false, createdAt: 3000 },
];

describe("groupStore", () => {
  beforeEach(() => {
    useGroupStore.setState({ groups: [], activeGroupId: null });
    vi.clearAllMocks();
  });

  describe("loadGroups", () => {
    it("从后端加载分组", async () => {
      vi.mocked(invoke).mockResolvedValue(mockGroups);
      await useGroupStore.getState().loadGroups();
      expect(useGroupStore.getState().groups).toEqual(mockGroups);
    });

    it("自动设置第一个分组为活跃分组", async () => {
      vi.mocked(invoke).mockResolvedValue(mockGroups);
      await useGroupStore.getState().loadGroups();
      expect(useGroupStore.getState().activeGroupId).toBe("grp-1");
    });

    it("后端失败时创建默认分组", async () => {
      vi.mocked(invoke).mockRejectedValue(new Error("no db"));
      await useGroupStore.getState().loadGroups();
      // Should attempt to create 3 default groups
      expect(invoke).toHaveBeenCalledWith("create_group", expect.any(Object));
    });

    it("首次启动数据库为空时创建默认分组", async () => {
      vi.mocked(invoke).mockImplementation(async (cmd: string) => {
        if (cmd === "get_groups") return [];
        return undefined;
      });
      await useGroupStore.getState().loadGroups();
      expect(invoke).toHaveBeenCalledWith("create_group", expect.any(Object));
      expect(useGroupStore.getState().groups.length).toBeGreaterThan(0);
    });

    it("已有activeGroupId时保持不变", async () => {
      useGroupStore.setState({ activeGroupId: "grp-2" });
      vi.mocked(invoke).mockResolvedValue(mockGroups);
      await useGroupStore.getState().loadGroups();
      expect(useGroupStore.getState().activeGroupId).toBe("grp-2");
    });
  });

  describe("addGroup", () => {
    it("创建新分组并调用后端", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useGroupStore.setState({ groups: [], activeGroupId: null });
      await useGroupStore.getState().addGroup({
        name: "测试分组",
        groupType: "application",
        sortOrder: 0,
        isExpanded: true,
        isLocked: false,
      });
      const { groups, activeGroupId } = useGroupStore.getState();
      expect(groups).toHaveLength(1);
      expect(groups[0].name).toBe("测试分组");
      expect(activeGroupId).toBe(groups[0].id);
      expect(invoke).toHaveBeenCalledWith("create_group", expect.objectContaining({
        group: expect.objectContaining({ name: "测试分组" }),
      }));
    });

    it("自动设置为活跃分组（当无活跃分组时）", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useGroupStore.setState({ groups: [], activeGroupId: null });
      await useGroupStore.getState().addGroup({
        name: "新分组",
        groupType: "url",
        sortOrder: 0,
        isExpanded: true,
        isLocked: false,
      });
      expect(useGroupStore.getState().activeGroupId).toBeTruthy();
    });
  });

  describe("updateGroup", () => {
    it("更新已有分组", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useGroupStore.setState({ groups: [...mockGroups], activeGroupId: "grp-1" });
      await useGroupStore.getState().updateGroup("grp-1", { name: "新名称" });
      expect(useGroupStore.getState().groups[0].name).toBe("新名称");
      expect(invoke).toHaveBeenCalledWith("update_group", expect.objectContaining({
        id: "grp-1",
      }));
    });

    it("不存在的分组不做任何操作", async () => {
      useGroupStore.setState({ groups: [...mockGroups] });
      await useGroupStore.getState().updateGroup("nonexistent", { name: "test" });
      expect(invoke).not.toHaveBeenCalled();
    });
  });

  describe("deleteGroup", () => {
    it("删除分组并更新状态", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useGroupStore.setState({ groups: [...mockGroups], activeGroupId: "grp-1" });
      await useGroupStore.getState().deleteGroup("grp-1");
      expect(useGroupStore.getState().groups).toHaveLength(2);
      expect(useGroupStore.getState().groups.find((g) => g.id === "grp-1")).toBeUndefined();
    });

    it("删除活跃分组后切换到第一个", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useGroupStore.setState({ groups: [...mockGroups], activeGroupId: "grp-1" });
      await useGroupStore.getState().deleteGroup("grp-1");
      expect(useGroupStore.getState().activeGroupId).toBe("grp-2");
    });

    it("删除非活跃分组不影响activeGroupId", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useGroupStore.setState({ groups: [...mockGroups], activeGroupId: "grp-1" });
      await useGroupStore.getState().deleteGroup("grp-2");
      expect(useGroupStore.getState().activeGroupId).toBe("grp-1");
    });
  });

  describe("setActiveGroup", () => {
    it("设置活跃分组", () => {
      useGroupStore.getState().setActiveGroup("grp-2");
      expect(useGroupStore.getState().activeGroupId).toBe("grp-2");
    });
  });

  describe("toggleExpand", () => {
    it("切换展开状态", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useGroupStore.setState({ groups: [...mockGroups] });
      await useGroupStore.getState().toggleExpand("grp-1");
      expect(useGroupStore.getState().groups[0].isExpanded).toBe(false);
    });

    it("不存在的分组不做操作", async () => {
      useGroupStore.setState({ groups: [...mockGroups] });
      await useGroupStore.getState().toggleExpand("nonexistent");
      expect(invoke).not.toHaveBeenCalled();
    });
  });

  describe("分组解锁状态", () => {
    it("解锁后记录到会话列表且不重复", () => {
      useGroupStore.getState().unlockGroup("grp-1");
      useGroupStore.getState().unlockGroup("grp-1");
      expect(useGroupStore.getState().unlockedGroups).toEqual(["grp-1"]);
    });

    it("锁定后从会话列表移除", () => {
      useGroupStore.setState({ unlockedGroups: ["grp-1", "grp-2"] });
      useGroupStore.getState().lockGroup("grp-1");
      expect(useGroupStore.getState().unlockedGroups).toEqual(["grp-2"]);
    });
  });

  describe("reorderGroups", () => {
    it("只在同类型内重排并写回 sortOrder", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      const groups = [
        { ...mockGroups[0], id: "a", sortOrder: 0 },
        { ...mockGroups[0], id: "b", sortOrder: 1 },
        { ...mockGroups[1], id: "f", sortOrder: 0 },
      ];
      useGroupStore.setState({ groups });

      await useGroupStore.getState().reorderGroups("application", ["b", "a"]);

      const state = useGroupStore.getState().groups;
      expect(state.find((g) => g.id === "b")?.sortOrder).toBe(0);
      expect(state.find((g) => g.id === "a")?.sortOrder).toBe(1);
      // 其他类型的分组不受影响
      expect(state.find((g) => g.id === "f")?.sortOrder).toBe(0);
      expect(invoke).toHaveBeenCalledWith("update_group", expect.objectContaining({ id: "b" }));
    });
  });
});
