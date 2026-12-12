import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { notifyError, notifyLaunchError } from "../lib/toast";

export interface Shortcut {
  id: string;
  name: string;
  target: string;
  iconPath?: string;
  iconCache?: string;
  args?: string;
  workDir?: string;
  runType: "normal" | "maximized" | "minimized" | "admin";
  /** command = 音速启动导入的系统动作（关机/重启/锁屏/音量…），target 存 `#ShutDown` 这类标记 */
  shortcutType: "application" | "folder" | "url" | "file" | "command";
  groupId: string;
  sortOrder: number;
  useCount: number;
  lastUsed?: number;
  createdAt: number;
  hotkey?: string;
  note?: string;
  /** 网址快速登录：none=系统浏览器打开，fill=自动填充，auto=填充并提交 */
  loginMode?: "none" | "fill" | "auto";
  loginUser?: string;
  /** 明文密码，仅创建/更新时传给后端；读取时不会返回 */
  loginPassword?: string;
  /** 后端派生：库里是否已保存密码 */
  hasPassword?: boolean;
}

interface ShortcutState {
  shortcuts: Shortcut[];
  viewMode: "large" | "small" | "list" | "detail";
  searchQuery: string;
  searchResults: Shortcut[];
  loadShortcuts: (groupId: string) => Promise<void>;
  addShortcut: (shortcut: Omit<Shortcut, "id" | "useCount" | "lastUsed" | "createdAt" | "sortOrder">) => Promise<void>;
  updateShortcut: (id: string, updates: Partial<Shortcut>) => Promise<void>;
  deleteShortcut: (id: string) => Promise<void>;
  deleteShortcuts: (ids: string[]) => Promise<void>;
  launchShortcut: (id: string, runType?: string) => Promise<void>;
  setViewMode: (mode: "large" | "small" | "list" | "detail") => void;
  loadViewMode: () => Promise<void>;
  setSearchQuery: (query: string) => void;
  searchShortcuts: (query: string) => Promise<void>;
  reorderShortcuts: (groupId: string, ids: string[]) => Promise<void>;
  moveShortcut: (id: string, targetGroupId: string, targetIndex: number) => Promise<void>;
  importShortcuts: (shortcuts: Shortcut[]) => Promise<void>;
}

export const useShortcutStore = create<ShortcutState>((set, get) => ({
  shortcuts: [],
  viewMode: "list",
  searchQuery: "",
  searchResults: [],

  loadShortcuts: async (groupId) => {
    try {
      const shortcuts = await invoke<Shortcut[]>("get_shortcuts", { groupId });
      set({ shortcuts });
    } catch (err) {
      console.error("Failed to load shortcuts:", err);
      set({ shortcuts: [] });
    }
  },

  addShortcut: async (shortcutData) => {
    try {
      // 图标提取失败不应阻断添加，退化到类型 emoji。
      let iconCache: string | undefined;
      if (shortcutData.shortcutType === "application" || shortcutData.shortcutType === "file") {
        try {
          const realPath = await invoke<string>("resolve_target_path", { target: shortcutData.target });
          const dataUrl = await invoke<string>("extract_icon", { path: realPath });
          if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
            iconCache = dataUrl;
          }
        } catch {}
      } else if (shortcutData.shortcutType === "url") {
        // 网站图标抓取失败不阻断添加，列表里回退到 emoji
        try {
          const favicon = await invoke<{ dataUrl: string }>("fetch_favicon", { url: shortcutData.target });
          if (favicon?.dataUrl?.startsWith("data:image/")) iconCache = favicon.dataUrl;
        } catch {}
      }
      const shortcut: Shortcut = {
        ...shortcutData,
        iconCache,
        id: `sc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        useCount: 0,
        createdAt: Date.now(),
        sortOrder: get().shortcuts.length,
      };
      await invoke("create_shortcut", { shortcut });
      set((state) => ({ shortcuts: [...state.shortcuts, shortcut] }));
    } catch (err) {
      console.error("Failed to add shortcut:", err);
      notifyError(err, "添加快捷方式失败");
    }
  },

  updateShortcut: async (id, updates) => {
    try {
      // 搜索结果里的快捷方式不在当前分组列表中，也要允许编辑。
      const existing = get().shortcuts.find((s) => s.id === id)
        ?? get().searchResults.find((s) => s.id === id);
      if (!existing && !(updates as Partial<Shortcut>).id) return;
      const updated = { ...(existing ?? (updates as Shortcut)), ...updates, id };
      await invoke("update_shortcut", { id, shortcut: updated });
      set((state) => ({
        shortcuts: state.shortcuts.map((s) => (s.id === id ? updated : s)),
        searchResults: state.searchResults.map((s) => (s.id === id ? updated : s)),
      }));
    } catch (err) {
      console.error("Failed to update shortcut:", err);
      notifyError(err, "保存快捷方式失败");
    }
  },

  deleteShortcut: async (id) => {
    try {
      await invoke("delete_shortcut", { id });
      set((state) => ({
        shortcuts: state.shortcuts.filter((s) => s.id !== id),
        searchResults: state.searchResults.filter((s) => s.id !== id),
      }));
    } catch (err) {
      console.error("Failed to delete shortcut:", err);
      notifyError(err, "删除快捷方式失败");
    }
  },

  deleteShortcuts: async (ids) => {
    const removing = new Set(ids);
    // 两处都要快照：原先只回滚 shortcuts，搜索结果里会残留已删条目
    const prev = get().shortcuts;
    const prevSearch = get().searchResults;
    set((state) => ({
      shortcuts: state.shortcuts.filter((s) => !removing.has(s.id)),
      searchResults: state.searchResults.filter((s) => !removing.has(s.id)),
    }));
    try {
      await Promise.all(ids.map((id) => invoke("delete_shortcut", { id })));
    } catch (err) {
      console.error("Failed to delete shortcuts:", err);
      set({ shortcuts: prev, searchResults: prevSearch });
      notifyError(err, `批量删除失败（已还原 ${ids.length} 项）`);
    }
  },

  launchShortcut: async (id, runType) => {
    try {
      const target = get().shortcuts.find((s) => s.id === id)
        || get().searchResults.find((s) => s.id === id);
      // 配了快速登录时，密码在后端解密并注入独立窗口，前端拿不到明文
      if (target?.loginMode && target.loginMode !== "none") {
        await invoke("launch_login_shortcut", { id });
      } else {
        await invoke("launch_shortcut", { id, runType });
      }
      // 后端负责写入 use_count，这里只同步本地显示，避免双重计数。
      set((state) => ({
        shortcuts: state.shortcuts.map((s) =>
          s.id === id
            ? { ...s, useCount: s.useCount + 1, lastUsed: Date.now() }
            : s
        ),
      }));
    } catch (err) {
      console.error("Failed to launch shortcut:", err);
      // 后端已经给出「启动失败：具体原因 + 实际路径」，别再叠一层前缀
      notifyLaunchError(err);
    }
  },

  setViewMode: (viewMode) => {
    set({ viewMode });
    invoke("set_config", { key: "viewMode", value: viewMode }).catch(() => {});
  },

  loadViewMode: async () => {
    try {
      const value = await invoke<string | null>("get_config", { key: "viewMode" });
      if (value === "large" || value === "small" || value === "list" || value === "detail") {
        set({ viewMode: value });
      }
    } catch {}
  },
  setSearchQuery: (searchQuery) => set({ searchQuery }),

  searchShortcuts: async (query) => {
    if (!query.trim()) {
      set({ searchResults: [] });
      return;
    }
    try {
      const results = await invoke<Shortcut[]>("search_shortcuts", { query });
      set({ searchResults: results });
    } catch (err) {
      console.error("Failed to search shortcuts:", err);
      set({ searchResults: [] });
    }
  },

  reorderShortcuts: async (groupId, ids) => {
    const prevShortcuts = get().shortcuts;
    try {
      const { shortcuts } = get();
      const updates: Promise<void>[] = [];
      const updated = shortcuts.map((s) => {
        if (s.groupId === groupId) {
          const newOrder = ids.indexOf(s.id);
          if (newOrder >= 0 && newOrder !== s.sortOrder) {
            const newS = { ...s, sortOrder: newOrder };
            updates.push(invoke("update_shortcut", { id: s.id, shortcut: newS }));
            return newS;
          }
        }
        return s;
      });
      set({ shortcuts: updated });
      await Promise.all(updates);
    } catch (err) {
      console.error("Failed to reorder shortcuts:", err);
      set({ shortcuts: prevShortcuts });
    }
  },

  moveShortcut: async (id, targetGroupId, targetIndex) => {
    const prevShortcuts = get().shortcuts;
    const moving = prevShortcuts.find((s) => s.id === id);
    if (!moving) return;

    const sourceGroupId = moving.groupId;

    // 同组内拖动只是调整顺序；走通用分支会把同一分组拼两遍，导致条目重复。
    if (sourceGroupId === targetGroupId) {
      const list = prevShortcuts
        .filter((s) => s.groupId === targetGroupId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((s) => s.id);
      const from = list.indexOf(id);
      const others = list.filter((item) => item !== id);
      // targetIndex 是按含拖拽项的 DOM 计算的，拖拽项在前时要减一才等价于「插到 others 的第几位」。
      const insertAt = Math.max(
        0,
        Math.min(from !== -1 && from < targetIndex ? targetIndex - 1 : targetIndex, others.length),
      );
      others.splice(insertAt, 0, id);
      await get().reorderShortcuts(targetGroupId, others);
      return;
    }
    const source = prevShortcuts
      .filter((s) => s.groupId === sourceGroupId && s.id !== id)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((s, index) => ({ ...s, sortOrder: index }));

    const target = prevShortcuts
      .filter((s) => s.groupId === targetGroupId && s.id !== id)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const insertIndex = Math.max(0, Math.min(targetIndex, target.length));
    const moved = { ...moving, groupId: targetGroupId, sortOrder: insertIndex };
    target.splice(insertIndex, 0, moved);
    const normalizedTarget = target.map((s, index) => ({ ...s, sortOrder: index }));

    const untouched = prevShortcuts.filter(
      (s) => s.groupId !== sourceGroupId && s.groupId !== targetGroupId && s.id !== id,
    );
    const nextShortcuts = [...untouched, ...source, ...normalizedTarget];
    set({ shortcuts: nextShortcuts });

    try {
      await Promise.all(
        [...source, ...normalizedTarget].map((s) =>
          invoke("update_shortcut", { id: s.id, shortcut: s }),
        ),
      );
    } catch (err) {
      console.error("Failed to move shortcut:", err);
      set({ shortcuts: prevShortcuts });
    }
  },

  importShortcuts: async (shortcuts) => {
    try {
      for (const sc of shortcuts) {
        await invoke("create_shortcut", { shortcut: sc });
      }
      const groupIds = [...new Set(shortcuts.map((sc) => sc.groupId))];
      await Promise.all(groupIds.map((gid) => get().loadShortcuts(gid)));
    } catch (err) {
      console.error("Failed to import shortcuts:", err);
    }
  },
}));

