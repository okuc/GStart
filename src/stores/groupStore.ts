import { create } from "zustand";
import { notifyError } from "../lib/toast";
import { invoke } from "@tauri-apps/api/core";

export interface Group {
  id: string;
  name: string;
  groupType: "application" | "folder" | "url" | "contact" | "computer" | string;
  icon?: string;
  sortOrder: number;
  isExpanded: boolean;
  isLocked: boolean;
  password?: string;
  /** 分组背景色（#rrggbb），为空使用主题色 */
  bgColor?: string;
  createdAt: number;
}

interface GroupState {
  groups: Group[];
  activeGroupId: string | null;
  /** 本次会话内已解锁的分组（不落库，重启后重新锁定） */
  unlockedGroups: string[];
  loadGroups: () => Promise<void>;
  addGroup: (group: Omit<Group, "id" | "createdAt">) => Promise<void>;
  updateGroup: (id: string, updates: Partial<Group>) => Promise<void>;
  deleteGroup: (id: string) => Promise<void>;
  reorderGroups: (groupType: string, ids: string[]) => Promise<void>;
  setActiveGroup: (id: string) => void;
  toggleExpand: (id: string) => Promise<void>;
  unlockGroup: (id: string) => void;
  lockGroup: (id: string) => void;
}

const DEFAULT_GROUPS: Omit<Group, "id" | "createdAt">[] = [
  { name: "常用软件", groupType: "application", sortOrder: 0, isExpanded: true, isLocked: false },
  { name: "常用文件夹", groupType: "folder", sortOrder: 1, isExpanded: true, isLocked: false },
  { name: "常用网址", groupType: "url", sortOrder: 2, isExpanded: true, isLocked: false },
  { name: "系统工具", groupType: "computer", sortOrder: 3, isExpanded: true, isLocked: false },
];

export const useGroupStore = create<GroupState>((set, get) => ({
  groups: [],
  activeGroupId: null,
  unlockedGroups: [],

  loadGroups: async () => {
    let groups: Group[] = [];
    try {
      groups = await invoke<Group[]>("get_groups");
    } catch (err) {
      console.error("Failed to load groups:", err);
    }
    // 首次启动时数据库为空（不算错误），必须在这里补全默认分组。
    if (groups.length === 0) {
      for (const d of DEFAULT_GROUPS) {
        await get().addGroup(d);
      }
      groups = get().groups;
    }
    set((state) => ({
      groups,
      activeGroupId: state.activeGroupId || groups[0]?.id || null,
    }));
  },

  addGroup: async (groupData) => {
    try {
      const group: Group = {
        ...groupData,
        id: `grp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        createdAt: Date.now(),
      };
      await invoke("create_group", { group });
      set((state) => ({
        groups: [...state.groups, group],
        activeGroupId: state.activeGroupId || group.id,
      }));
    } catch (err) {
      console.error("Failed to add group:", err);
      notifyError(err, "创建分组失败");
    }
  },

  updateGroup: async (id, updates) => {
    try {
      const existing = get().groups.find((g) => g.id === id);
      if (!existing) return;
      const updated = { ...existing, ...updates };
      await invoke("update_group", { id, group: updated });
      set((state) => ({
        groups: state.groups.map((g) => (g.id === id ? updated : g)),
      }));
    } catch (err) {
      console.error("Failed to update group:", err);
      notifyError(err, "保存分组失败");
    }
  },

  deleteGroup: async (id) => {
    try {
      await invoke("delete_group", { id });
      set((state) => {
        const remaining = state.groups.filter((g) => g.id !== id);
        return {
          groups: remaining,
          activeGroupId:
            state.activeGroupId === id
              ? remaining[0]?.id ?? null
              : state.activeGroupId,
        };
      });
    } catch (err) {
      console.error("Failed to delete group:", err);
      notifyError(err, "删除分组失败");
    }
  },

  // 分组排序只在同一类型内比较，所以按类型重排并把 sort_order 归一化为下标。
  reorderGroups: async (groupType, ids) => {
    const prevGroups = get().groups;
    const updates: Promise<unknown>[] = [];
    const nextGroups = prevGroups.map((g) => {
      if (g.groupType !== groupType) return g;
      const index = ids.indexOf(g.id);
      if (index < 0 || index === g.sortOrder) return g;
      const next = { ...g, sortOrder: index };
      updates.push(invoke("update_group", { id: g.id, group: next }));
      return next;
    });

    const sorted = [...nextGroups].sort((a, b) => a.sortOrder - b.sortOrder);
    set({ groups: sorted });
    try {
      await Promise.all(updates);
    } catch (err) {
      console.error("Failed to reorder groups:", err);
      notifyError(err, "分组排序未能保存（已还原）");
      set({ groups: prevGroups });
    }
  },

  setActiveGroup: (id) => set({ activeGroupId: id }),

  unlockGroup: (id) =>
    set((state) => ({
      unlockedGroups: state.unlockedGroups.includes(id)
        ? state.unlockedGroups
        : [...state.unlockedGroups, id],
    })),

  lockGroup: (id) =>
    set((state) => ({
      unlockedGroups: state.unlockedGroups.filter((item) => item !== id),
    })),  toggleExpand: async (id) => {
    const group = get().groups.find((g) => g.id === id);
    if (!group) return;
    const updated = { ...group, isExpanded: !group.isExpanded };
    try {
      await invoke("update_group", { id, group: updated });
    } catch {}
    set((state) => ({
      groups: state.groups.map((g) => (g.id === id ? updated : g)),
    }));
  },
}));
