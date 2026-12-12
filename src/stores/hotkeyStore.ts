import { create } from "zustand";
import { notifyError, notifyLaunchError, toast } from "../lib/toast";
import { invoke } from "@tauri-apps/api/core";
import { register, unregister, isRegistered } from "@tauri-apps/plugin-global-shortcut";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";

const HOTKEY_DEBOUNCE_MS = 300;
const hotkeyTriggerTimes = new Map<string, number>();
let mouseListenerStarted = false;

/// 返回存在冲突（启用的相同组合键）的热键 ID 集合。
export function getConflictingHotkeyIds(hotkeys: Hotkey[]): Set<string> {
  const seen = new Map<string, string>();
  const conflicts = new Set<string>();
  for (const hk of hotkeys) {
    if (!hk.enabled || !hk.keyCombination) continue;
    const key = `${hk.triggerType}:${hk.keyCombination.toLowerCase()}`;
    const previous = seen.get(key);
    if (previous) {
      conflicts.add(previous);
      conflicts.add(hk.id);
    } else {
      seen.set(key, hk.id);
    }
  }
  return conflicts;
}

export interface Hotkey {
  id: string;
  name: string;
  keyCombination: string;
  actionType: "toggle_window" | "launch_shortcut" | "system_action";
  actionTarget?: string;
  enabled: boolean;
  triggerType: "keyboard" | "mouse";
}

interface HotkeyState {
  hotkeys: Hotkey[];
  loaded: boolean;
  loadHotkeys: () => Promise<void>;
  addHotkey: (hotkey: Omit<Hotkey, "id">) => Promise<void>;
  updateHotkey: (id: string, updates: Partial<Hotkey>) => Promise<void>;
  deleteHotkey: (id: string) => Promise<void>;
  registerAll: () => Promise<void>;
  unregisterAll: () => Promise<void>;
  listenMouseHotkey: () => Promise<void>;
}

async function executeAction(hotkey: Hotkey) {
  const now = Date.now();
  const triggerKey = hotkey.id || hotkey.keyCombination;
  const lastTriggeredAt = hotkeyTriggerTimes.get(triggerKey) ?? 0;
  if (now - lastTriggeredAt < HOTKEY_DEBOUNCE_MS) {
    return;
  }
  hotkeyTriggerTimes.set(triggerKey, now);

  switch (hotkey.actionType) {
    case "toggle_window": {
      // 统一走 backend：隐藏后再显示时，光调前端 show() 有时不会把窗口激活
      // （窗口是 alwaysOnTop + skipTaskbar），看起来就像热键失效了
      const win = getCurrentWindow();
      // 用后端的 Win32 可见性判断：Tauri 的 isVisible() 是缓存，
      // 与我们直接 ShowWindow 的结果可能不一致，会把这个热键变成「反向」
      const visible = await invoke<boolean>("is_main_window_visible").catch(() =>
        win.isVisible()
      );
      try {
        await invoke(visible ? "hide_main_window" : "show_main_window");
      } catch (err) {
        // 极端情况下退回前端 API，至少保证热键有反应
        console.error("窗口切换失败，退回前端 API:", err);
        if (visible) {
          await win.hide();
        } else {
          await win.show();
          await win.setFocus();
        }
      }
      break;
    }
    case "launch_shortcut":
      if (hotkey.actionTarget) {
        try {
          await invoke("launch_shortcut", { id: hotkey.actionTarget });
        } catch (err) {
          // 热键按下后什么反应都没有最难排查，这里至少把原因说出来
          notifyLaunchError(err);
        }
      }
      break;
    case "system_action":
      if (hotkey.actionTarget) {
        try {
          await invoke("system_command", { action: hotkey.actionTarget });
        } catch {}
      }
      break;
  }
}

export const useHotkeyStore = create<HotkeyState>((set, get) => ({
  hotkeys: [],
  loaded: false,

  loadHotkeys: async () => {
    try {
      const hotkeys = await invoke<Hotkey[]>("get_hotkeys");
      set({ hotkeys, loaded: true });
    } catch (err) {
      console.error("Failed to load hotkeys:", err);
      // 即使读取失败也标记为已加载，否则默认热键永远建不出来
      set({ loaded: true });
    }
  },

  addHotkey: async (hotkeyData) => {
    try {
      const hotkey: Hotkey = {
        ...hotkeyData,
        id: `hk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        triggerType: hotkeyData.triggerType || "keyboard",
      };
      await invoke("create_hotkey", { hotkey });
      set((state) => ({ hotkeys: [...state.hotkeys, hotkey] }));
      if (hotkey.enabled && hotkey.keyCombination) {
        if (hotkey.triggerType === "mouse") {
          await invoke("register_mouse_hotkey", { id: hotkey.id, keyCombination: hotkey.keyCombination });
        } else {
          try {
            await register(hotkey.keyCombination, () => executeAction(hotkey));
          } catch (err) {
            console.error("Failed to register hotkey:", err);
            // 条目已经入库，但系统层面没占住这个组合：如实说明，别让用户以为已生效
            toast(
              `热键 ${hotkey.keyCombination} 注册失败，可能被其它程序占用。已保存，但暂不生效。`,
              "error",
            );
          }
        }
      }
    } catch (err) {
      console.error("Failed to add hotkey:", err);
      notifyError(err, "添加热键失败");
    }
  },

  updateHotkey: async (id, updates) => {
    const existing = get().hotkeys.find((h) => h.id === id);
    if (!existing) return;
    const updated = { ...existing, ...updates };
    try {
      await invoke("update_hotkey", { id, hotkey: updated });
      // 注销旧的
      if (existing.keyCombination) {
        if (existing.triggerType === "mouse") {
          await invoke("unregister_mouse_hotkey", { keyCombination: existing.keyCombination }).catch(() => {});
        } else {
          try { await unregister(existing.keyCombination); } catch {}
        }
      }
      // 注册新的
      if (updated.enabled && updated.keyCombination) {
        if (updated.triggerType === "mouse") {
          await invoke("register_mouse_hotkey", { id: updated.id, keyCombination: updated.keyCombination });
        } else {
          try {
            await register(updated.keyCombination, () => executeAction(updated));
          } catch (err) {
            console.error("Failed to register hotkey:", err);
            toast(
              `热键 ${updated.keyCombination} 注册失败，可能被其它程序占用。已保存，但暂不生效。`,
              "error",
            );
          }
        }
      }
      set((state) => ({
        hotkeys: state.hotkeys.map((h) => (h.id === id ? updated : h)),
      }));
    } catch (err) {
      console.error("Failed to update hotkey:", err);
      notifyError(err, "更新热键失败");
    }
  },

  deleteHotkey: async (id) => {
    const existing = get().hotkeys.find((h) => h.id === id);
    if (!existing) return;
    try {
      await invoke("delete_hotkey", { id });
      hotkeyTriggerTimes.delete(existing.id);
      if (existing.keyCombination) {
        if (existing.triggerType === "mouse") {
          await invoke("unregister_mouse_hotkey", { keyCombination: existing.keyCombination }).catch(() => {});
        } else {
          try { await unregister(existing.keyCombination); } catch {}
        }
      }
      set((state) => ({
        hotkeys: state.hotkeys.filter((h) => h.id !== id),
      }));
    } catch (err) {
      console.error("Failed to delete hotkey:", err);
      notifyError(err, "删除热键失败");
    }
  },

  registerAll: async () => {
    const { hotkeys } = get();
    for (const hk of hotkeys) {
      if (hk.enabled && hk.keyCombination) {
        if (hk.triggerType === "mouse") {
          await invoke("register_mouse_hotkey", { id: hk.id, keyCombination: hk.keyCombination }).catch(() => {});
        } else {
          try {
            const reg = await isRegistered(hk.keyCombination);
            if (!reg) {
              await register(hk.keyCombination, () => executeAction(hk));
            }
          } catch (err) {
            console.error(`Failed to register ${hk.keyCombination}:`, err);
          }
        }
      }
    }
  },

  unregisterAll: async () => {
    const { hotkeys } = get();
    for (const hk of hotkeys) {
      if (hk.triggerType === "mouse") {
        await invoke("unregister_mouse_hotkey", { keyCombination: hk.keyCombination }).catch(() => {});
      } else {
        try { await unregister(hk.keyCombination); } catch {}
      }
    }
  },

  listenMouseHotkey: async () => {
    if (mouseListenerStarted) return;
    mouseListenerStarted = true;
    try {
      await listen<string>("mouse-hotkey-triggered", (event) => {
        const hotkeyId = event.payload;
        const hotkey = get().hotkeys.find((h) => h.id === hotkeyId);
        if (hotkey && hotkey.enabled) {
          executeAction(hotkey);
        }
      });
    } catch (err) {
      mouseListenerStarted = false;
      console.error("Failed to listen for mouse hotkeys:", err);
    }
  },
}));
