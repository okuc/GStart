import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";

export interface Tab {
  id: string;
  name: string;
  icon: string;
  type: string;
  sortOrder: number;
}

interface TabState {
  tabs: Tab[];
  loadTabs: () => Promise<void>;
  addTab: (name: string, icon: string) => Promise<void>;
  updateTab: (id: string, updates: Partial<Tab>) => Promise<void>;
  deleteTab: (id: string) => Promise<void>;
}

function generateType(name: string): string {
  // Generate a unique type string from name
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, "_")
    .replace(/^_|_$/g, "") || "custom";
  return `${base}_${Date.now().toString(36)}`;
}

export const useTabStore = create<TabState>((set, get) => ({
  tabs: [],

  loadTabs: async () => {
    try {
      const tabs = await invoke<Tab[]>("get_tabs");
      set({ tabs });
    } catch (err) {
      console.error("Failed to load tabs:", err);
    }
  },

  addTab: async (name: string, icon: string) => {
    try {
      const type = generateType(name);
      const tab: Tab = {
        id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        icon,
        type,
        sortOrder: get().tabs.length,
      };
      await invoke("create_tab", { tab });
      set((state) => ({ tabs: [...state.tabs, tab] }));
    } catch (err) {
      console.error("Failed to add tab:", err);
    }
  },

  updateTab: async (id: string, updates: Partial<Tab>) => {
    try {
      const existing = get().tabs.find((t) => t.id === id);
      if (!existing) return;
      const updated = { ...existing, ...updates };
      await invoke("update_tab", { id, tab: updated });
      set((state) => ({
        tabs: state.tabs.map((t) => (t.id === id ? updated : t)),
      }));
    } catch (err) {
      console.error("Failed to update tab:", err);
    }
  },

  deleteTab: async (id: string) => {
    try {
      await invoke("delete_tab", { id });
      set((state) => ({ tabs: state.tabs.filter((t) => t.id !== id) }));
    } catch (err) {
      console.error("Failed to delete tab:", err);
    }
  },
}));
