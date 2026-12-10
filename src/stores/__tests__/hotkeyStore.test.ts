import { describe, it, expect, beforeEach, vi } from "vitest";
import { useHotkeyStore } from "../hotkeyStore";
import { invoke } from "@tauri-apps/api/core";
import { register, unregister, isRegistered } from "@tauri-apps/plugin-global-shortcut";

const mockHotkeys = [
  { id: "hk-1", name: "显示/隐藏", keyCombination: "CommandOrControl+Alt+Z", actionType: "toggle_window" as const, enabled: true },
  { id: "hk-2", name: "启动Chrome", keyCombination: "CommandOrControl+Alt+C", actionType: "launch_shortcut" as const, actionTarget: "sc-1", enabled: false },
];

describe("hotkeyStore", () => {
  beforeEach(() => {
    useHotkeyStore.setState({ hotkeys: [] });
    vi.clearAllMocks();
  });

  describe("loadHotkeys", () => {
    it("从后端加载热键", async () => {
      vi.mocked(invoke).mockResolvedValue(mockHotkeys);
      await useHotkeyStore.getState().loadHotkeys();
      expect(useHotkeyStore.getState().hotkeys).toEqual(mockHotkeys);
    });
  });

  describe("addHotkey", () => {
    it("创建热键并注册", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useHotkeyStore.setState({ hotkeys: [] });
      await useHotkeyStore.getState().addHotkey({
        name: "Test", keyCombination: "CommandOrControl+Alt+T",
        actionType: "toggle_window", enabled: true,
      });
      expect(useHotkeyStore.getState().hotkeys).toHaveLength(1);
      expect(register).toHaveBeenCalled();
    });

    it("禁用的热键不注册", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      await useHotkeyStore.getState().addHotkey({
        name: "Test", keyCombination: "CommandOrControl+Alt+T",
        actionType: "toggle_window", enabled: false,
      });
      expect(register).not.toHaveBeenCalled();
    });
  });

  describe("updateHotkey", () => {
    it("更新热键并重新注册", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useHotkeyStore.setState({ hotkeys: [...mockHotkeys] });
      await useHotkeyStore.getState().updateHotkey("hk-1", { name: "新名称" });
      expect(useHotkeyStore.getState().hotkeys[0].name).toBe("新名称");
      // Should unregister old and register new
      expect(unregister).toHaveBeenCalled();
    });

    it("不存在的热键不做操作", async () => {
      useHotkeyStore.setState({ hotkeys: [...mockHotkeys] });
      await useHotkeyStore.getState().updateHotkey("nonexistent", { name: "test" });
      expect(invoke).not.toHaveBeenCalled();
    });
  });

  describe("deleteHotkey", () => {
    it("删除热键并注销", async () => {
      vi.mocked(invoke).mockResolvedValue(undefined);
      useHotkeyStore.setState({ hotkeys: [...mockHotkeys] });
      await useHotkeyStore.getState().deleteHotkey("hk-1");
      expect(useHotkeyStore.getState().hotkeys).toHaveLength(1);
      expect(unregister).toHaveBeenCalled();
    });
  });

  describe("registerAll", () => {
    it("注册所有启用的热键", async () => {
      vi.mocked(isRegistered).mockResolvedValue(false);
      useHotkeyStore.setState({ hotkeys: [...mockHotkeys] });
      await useHotkeyStore.getState().registerAll();
      // Only hk-1 is enabled
      expect(register).toHaveBeenCalledTimes(1);
    });

    it("已注册的热键跳过", async () => {
      vi.mocked(isRegistered).mockResolvedValue(true);
      useHotkeyStore.setState({ hotkeys: [mockHotkeys[0]] });
      await useHotkeyStore.getState().registerAll();
      expect(register).not.toHaveBeenCalled();
    });
  });

  describe("unregisterAll", () => {
    it("注销所有热键", async () => {
      useHotkeyStore.setState({ hotkeys: [...mockHotkeys] });
      await useHotkeyStore.getState().unregisterAll();
      expect(unregister).toHaveBeenCalledTimes(2);
    });
  });
});
