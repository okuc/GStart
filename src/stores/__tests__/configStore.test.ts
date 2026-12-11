import { describe, it, expect, beforeEach, vi } from "vitest";
import { useConfigStore } from "../configStore";
import { invoke } from "@tauri-apps/api/core";

describe("configStore", () => {
  beforeEach(() => {
    useConfigStore.setState({
      theme: "classic-blue", opacity: 1.0, dockPosition: "right",
      autoHide: true, alwaysOnTop: true, showInTray: true, hideDelay: 500,
    });
    vi.clearAllMocks();
  });

  describe("loadConfig", () => {
    it("从后端加载所有配置项", async () => {
      vi.mocked(invoke).mockImplementation(async (cmd: string, args?: any) => {
        if (cmd === "get_config") {
          const vals: Record<string, string> = {
            theme: "dark", opacity: "0.8", dockPosition: "left",
            autoHide: "false", alwaysOnTop: "false", hideDelay: "1000",
          };
          return vals[args?.key] ?? null;
        }
        return undefined;
      });
      await useConfigStore.getState().loadConfig();
      const s = useConfigStore.getState();
      expect(s.theme).toBe("dark");
      expect(s.opacity).toBe(0.8);
      expect(s.dockPosition).toBe("left");
      expect(s.autoHide).toBe(false);
      expect(s.alwaysOnTop).toBe(false);
      expect(s.hideDelay).toBe(1000);
    });

    it("配置缺失时使用默认值", async () => {
      vi.mocked(invoke).mockResolvedValue(null);
      await useConfigStore.getState().loadConfig();
      const s = useConfigStore.getState();
      expect(s.theme).toBe("classic-blue");
      expect(s.opacity).toBe(1.0);
      expect(s.dockPosition).toBe("right");
    });
  });

  describe("setters", () => {
    it("setTheme 更新主题并保存", () => {
      useConfigStore.getState().setTheme("dark");
      expect(useConfigStore.getState().theme).toBe("dark");
      expect(invoke).toHaveBeenCalledWith("set_config", { key: "theme", value: "dark" });
    });

    it("setOpacity 更新透明度并保存", () => {
      useConfigStore.getState().setOpacity(0.5);
      expect(useConfigStore.getState().opacity).toBe(0.5);
      expect(invoke).toHaveBeenCalledWith("set_config", { key: "opacity", value: "0.5" });
    });

    it("setDockPosition 更新停靠位置并保存", () => {
      useConfigStore.getState().setDockPosition("left");
      expect(useConfigStore.getState().dockPosition).toBe("left");
      expect(invoke).toHaveBeenCalledWith("set_config", { key: "dockPosition", value: "left" });
      expect(invoke).toHaveBeenCalledWith("dock_window", { position: "left" });
    });

    it("setAutoHide 更新自动隐藏并保存", () => {
      useConfigStore.getState().setAutoHide(false);
      expect(useConfigStore.getState().autoHide).toBe(false);
      expect(invoke).toHaveBeenCalledWith("set_config", { key: "autoHide", value: "false" });
    });

    it("setAlwaysOnTop 更新置顶并保存", () => {
      useConfigStore.getState().setAlwaysOnTop(false);
      expect(useConfigStore.getState().alwaysOnTop).toBe(false);
      expect(invoke).toHaveBeenCalledWith("set_config", { key: "alwaysOnTop", value: "false" });
      expect(invoke).toHaveBeenCalledWith("toggle_always_on_top", { enabled: false });
    });

    it("setHideDelay 更新延迟并保存", () => {
      useConfigStore.getState().setHideDelay(1000);
      expect(useConfigStore.getState().hideDelay).toBe(1000);
      expect(invoke).toHaveBeenCalledWith("set_config", { key: "hideDelay", value: "1000" });
    });

    it("setActiveTabId 记住面板并保存", () => {
      useConfigStore.getState().setActiveTabId("tab-vstart-2");
      expect(useConfigStore.getState().activeTabId).toBe("tab-vstart-2");
      expect(invoke).toHaveBeenCalledWith("set_config", { key: "activeTabId", value: "tab-vstart-2" });
    });

    it("setRelativeBaseDir 记住相对路径基准目录并保存", () => {
      useConfigStore.getState().setRelativeBaseDir("D:\\VStart");
      expect(useConfigStore.getState().relativeBaseDir).toBe("D:\\VStart");
      expect(invoke).toHaveBeenCalledWith("set_config", { key: "relativeBaseDir", value: "D:\\VStart" });
    });
  });

  describe("面板记忆", () => {
    it("loadConfig 恢复上次面板", async () => {
      vi.mocked(invoke).mockImplementation(async (cmd: string, args?: any) => {
        if (cmd === "get_config" && args?.key === "activeTabId") return "tab-kept";
        if (cmd === "get_config") return null;
        return undefined;
      });
      await useConfigStore.getState().loadConfig();
      expect(useConfigStore.getState().activeTabId).toBe("tab-kept");
    });
  });
});
