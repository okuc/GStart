import { create } from "zustand";
import { notifyError } from "../lib/toast";
import { invoke } from "@tauri-apps/api/core";

interface ConfigState {
  theme: string;
  opacity: number;
  dockPosition: "left" | "right" | "top" | "bottom";
  autoHide: boolean;
  alwaysOnTop: boolean;
  showInTray: boolean;
  hideDelay: number;
  tabViewMode: "text" | "icon";  // 标签栏：text=显示文字, icon=仅图标
  /** 界面缩放：0.9 ~ 1.4，作用于主窗口整体 */
  uiScale: number;
  /** 快捷方式排序：manual=手动拖拽, usage=使用频率, name=名称 */
  sortMode: "manual" | "usage" | "name";
  /** 当前选中的标签页 id：记住上次打开的面板，重启后恢复 */
  activeTabId: string;
  /** 相对路径基准目录：目标以 ./ 开头时相对它解析（VStart 安装目录） */
  relativeBaseDir: string;
  /** 每天启动时自动备份数据库 */
  autoBackup: boolean;
  /** 程序锁密码（存的是 sha256:xxx，空串表示未设置） */
  lockPassword: string;
  /** 开机自启属于操作系统状态（注册表），不写 config 表 */
  autostart: boolean;
  autostartError: string;
  loadConfig: () => Promise<void>;
  saveConfig: () => Promise<void>;
  setTheme: (theme: string) => void;
  setOpacity: (opacity: number) => void;
  setDockPosition: (pos: "left" | "right" | "top" | "bottom") => void;
  setAutoHide: (autoHide: boolean) => void;
  setAlwaysOnTop: (alwaysOnTop: boolean) => void;
  setHideDelay: (ms: number) => void;
  setTabViewMode: (mode: "text" | "icon") => void;
  setUiScale: (scale: number) => void;
  setSortMode: (mode: "manual" | "usage" | "name") => void;
  setActiveTabId: (id: string) => void;
  setRelativeBaseDir: (dir: string) => void;
  setShowInTray: (enabled: boolean) => Promise<void>;
  setAutoBackup: (enabled: boolean) => void;
  setAutostart: (enabled: boolean) => Promise<void>;
  setLockPassword: (value: string) => Promise<void>;
}

async function loadConfigValue(key: string, fallback: string): Promise<string> {
  try {
    const val = await invoke<string | null>("get_config", { key });
    return val ?? fallback;
  } catch {
    return fallback;
  }
}

async function saveConfigValue(key: string, value: string): Promise<void> {
  try {
    await invoke("set_config", { key, value });
  } catch (err) {
    console.error(`Failed to save config ${key}:`, err);
    // 统一出口：任何设置项没存进去都在这里提示，避免「改了设置重启就还原」的困惑
    notifyError(err, "设置未能保存，重启后可能还原");
  }
}

export const useConfigStore = create<ConfigState>((set, get) => ({
  theme: "classic-blue",
  opacity: 1.0,
  dockPosition: "right",
  autoHide: false,
  alwaysOnTop: true,
  showInTray: true,
  hideDelay: 500,
  tabViewMode: "text",
  uiScale: 1,
  sortMode: "manual",
  activeTabId: "",
  relativeBaseDir: "",
  autoBackup: true,
  lockPassword: "",
  autostart: false,
  autostartError: "",

  loadConfig: async () => {
    const [theme, opacity, dockPosition, autoHide, alwaysOnTop, hideDelay, tabViewMode, lockPassword, uiScale, sortMode, activeTabId, showInTray, autoBackup, relativeBaseDir] =
      await Promise.all([
        loadConfigValue("theme", "classic-blue"),
        loadConfigValue("opacity", "1.0"),
        loadConfigValue("dockPosition", "right"),
        loadConfigValue("autoHide", "false"),
        loadConfigValue("alwaysOnTop", "true"),
        loadConfigValue("hideDelay", "500"),
        loadConfigValue("tabViewMode", "text"),
        loadConfigValue("lock_password", ""),
        loadConfigValue("uiScale", "1"),
        loadConfigValue("sortMode", "manual"),
        loadConfigValue("activeTabId", ""),
        loadConfigValue("showInTray", "true"),
        loadConfigValue("autoBackup", "true"),
        loadConfigValue("relativeBaseDir", ""),
      ]);

    set({
      theme,
      opacity: parseFloat(opacity) || 1.0,
      dockPosition: dockPosition as any,
      autoHide: autoHide === "true",
      alwaysOnTop: alwaysOnTop === "true",
      hideDelay: parseInt(hideDelay) || 500,
      tabViewMode: tabViewMode as "text" | "icon",
      lockPassword,
      uiScale: Math.min(1.25, Math.max(0.85, parseFloat(uiScale) || 1)),
      sortMode: (["manual", "usage", "name"].includes(sortMode) ? sortMode : "manual") as
        | "manual" | "usage" | "name",
      activeTabId,
      relativeBaseDir,
      showInTray: showInTray !== "false",
      autoBackup: autoBackup !== "false",
    });

    // Apply native window settings
    try {
      await invoke("toggle_always_on_top", { enabled: get().alwaysOnTop });
      await invoke("set_window_opacity", { opacity: get().opacity });
      await invoke("set_tray_visible", { enabled: get().showInTray });
    } catch {}

    // 开机自启状态来自注册表，读取失败按「未开启」处理
    try {
      const enabled = await invoke<boolean>("get_autostart");
      set({ autostart: Boolean(enabled) });
    } catch {
      set({ autostart: false });
    }
  },

  saveConfig: async () => {
    const s = get();
    await Promise.all([
      saveConfigValue("theme", s.theme),
      saveConfigValue("opacity", s.opacity.toString()),
      saveConfigValue("dockPosition", s.dockPosition),
      saveConfigValue("autoHide", s.autoHide.toString()),
      saveConfigValue("alwaysOnTop", s.alwaysOnTop.toString()),
      saveConfigValue("hideDelay", s.hideDelay.toString()),
      saveConfigValue("tabViewMode", s.tabViewMode),
      saveConfigValue("uiScale", s.uiScale.toString()),
      saveConfigValue("sortMode", s.sortMode),
    ]);
  },

  setTheme: (theme) => {
    set({ theme });
    saveConfigValue("theme", theme);
  },

  setOpacity: (opacity) => {
    set({ opacity });
    saveConfigValue("opacity", opacity.toString());
    invoke("set_window_opacity", { opacity }).catch(() => {});
  },

  setDockPosition: (dockPosition) => {
    set({ dockPosition });
    saveConfigValue("dockPosition", dockPosition);
    invoke("dock_window", { position: dockPosition }).catch(() => {});
  },

  setAutoHide: (autoHide) => {
    set({ autoHide });
    saveConfigValue("autoHide", autoHide.toString());
  },

  setAlwaysOnTop: (alwaysOnTop) => {
    set({ alwaysOnTop });
    saveConfigValue("alwaysOnTop", alwaysOnTop.toString());
    invoke("toggle_always_on_top", { enabled: alwaysOnTop }).catch(() => {});
  },

  setHideDelay: (hideDelay) => {
    set({ hideDelay });
    saveConfigValue("hideDelay", hideDelay.toString());
  },

  setTabViewMode: (tabViewMode) => {
    set({ tabViewMode });
    saveConfigValue("tabViewMode", tabViewMode);
  },

  setUiScale: (uiScale) => {
    const value = Math.min(1.25, Math.max(0.85, uiScale));
    set({ uiScale: value });
    saveConfigValue("uiScale", value.toString());
  },

  setSortMode: (sortMode) => {
    set({ sortMode });
    saveConfigValue("sortMode", sortMode);
  },

  setActiveTabId: (activeTabId) => {
    set({ activeTabId });
    saveConfigValue("activeTabId", activeTabId);
  },

  setRelativeBaseDir: (relativeBaseDir) => {
    set({ relativeBaseDir });
    saveConfigValue("relativeBaseDir", relativeBaseDir);
  },

  setAutoBackup: (autoBackup) => {
    set({ autoBackup });
    saveConfigValue("autoBackup", autoBackup.toString());
  },

  setShowInTray: async (enabled) => {
    set({ showInTray: enabled });
    saveConfigValue("showInTray", enabled.toString());
    try {
      await invoke("set_tray_visible", { enabled });
    } catch (err) {
      console.error("Failed to toggle tray icon:", err);
      notifyError(err, "托盘图标切换失败");
    }
  },

  setLockPassword: async (value) => {
    await invoke("set_config", { key: "lock_password", value });
    set({ lockPassword: value });
  },

  setAutostart: async (enabled) => {
    try {
      await invoke("set_autostart", { enabled });
      set({ autostart: enabled, autostartError: "" });
    } catch (err) {
      set({ autostartError: String(err) });
    }
  },
}));
