import { describe, it, expect, beforeEach, vi } from "vitest";
import { useSkinStore, applySkin, initSkin } from "../skinStore";

const skins = useSkinStore.getState().skins;

describe("skinStore", () => {
  beforeEach(() => {
    useSkinStore.setState({ currentSkinId: "classic-blue", skins });
    document.documentElement.style.cssText = "";
  });

  describe("初始状态", () => {
    it("默认皮肤为 classic-blue", () => {
      expect(useSkinStore.getState().currentSkinId).toBe("classic-blue");
    });

    it("内置5种皮肤", () => {
      expect(skins).toHaveLength(5);
    });

    it("每种皮肤有完整颜色配置", () => {
      const requiredKeys = [
        "titlebarStart", "titlebarEnd", "titlebarText",
        "background", "backgroundSecondary", "text", "textSecondary",
        "border", "accent", "hover", "selected",
        "scrollbar", "scrollbarThumb",
        "tabActive", "tabInactive", "groupHeader",
        "shortcutHover", "menuBg", "menuHover",
      ];
      for (const skin of skins) {
        for (const key of requiredKeys) {
          expect(skin.colors).toHaveProperty(key);
        }
      }
    });
  });

  describe("getCurrentSkin", () => {
    it("返回当前皮肤", () => {
      const skin = useSkinStore.getState().getCurrentSkin();
      expect(skin.id).toBe("classic-blue");
    });

    it("切换后返回新皮肤", () => {
      useSkinStore.setState({ currentSkinId: "dark" });
      const skin = useSkinStore.getState().getCurrentSkin();
      expect(skin.id).toBe("dark");
    });

    it("无效ID时回退到第一个皮肤", () => {
      useSkinStore.setState({ currentSkinId: "nonexistent" });
      const skin = useSkinStore.getState().getCurrentSkin();
      expect(skin.id).toBe("classic-blue");
    });
  });

  describe("setSkin", () => {
    it("更新 currentSkinId", () => {
      useSkinStore.getState().setSkin("dark");
      expect(useSkinStore.getState().currentSkinId).toBe("dark");
    });

    it("调用 invoke 保存配置", async () => {
      const { invoke } = await import("@tauri-apps/api/core");
      useSkinStore.getState().setSkin("green");
      // invoke is called asynchronously
      await new Promise((r) => setTimeout(r, 10));
      expect(invoke).toHaveBeenCalledWith("set_config", { key: "skin", value: "green" });
    });
  });
});

describe("applySkin", () => {
  beforeEach(() => {
    document.documentElement.style.cssText = "";
  });

  it("设置所有CSS自定义属性", () => {
    const skin = skins[0]; // classic-blue
    applySkin(skin);
    const root = document.documentElement;
    expect(root.style.getPropertyValue("--titlebar-start")).toBe(skin.colors.titlebarStart);
    expect(root.style.getPropertyValue("--bg")).toBe(skin.colors.background);
    expect(root.style.getPropertyValue("--text")).toBe(skin.colors.text);
    expect(root.style.getPropertyValue("--accent")).toBe(skin.colors.accent);
    expect(root.style.getPropertyValue("--border")).toBe(skin.colors.border);
  });

  it("切换皮肤后CSS属性更新", () => {
    applySkin(skins[0]); // classic-blue
    applySkin(skins[1]); // dark
    const root = document.documentElement;
    expect(root.style.getPropertyValue("--bg")).toBe("#1e1e1e");
    expect(root.style.getPropertyValue("--text")).toBe("#e0e0e0");
  });
});

describe("initSkin", () => {
  beforeEach(() => {
    useSkinStore.setState({ currentSkinId: "classic-blue" });
  });

  it("从配置加载皮肤", async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    vi.mocked(invoke).mockResolvedValue("dark");
    initSkin();
    await new Promise((r) => setTimeout(r, 10));
    expect(useSkinStore.getState().currentSkinId).toBe("dark");
  });

  it("配置为空时不改变默认", async () => {
    useSkinStore.setState({ currentSkinId: "classic-blue" });
    const { invoke } = await import("@tauri-apps/api/core");
    vi.mocked(invoke).mockResolvedValue(null);
    initSkin();
    await new Promise((r) => setTimeout(r, 10));
    expect(useSkinStore.getState().currentSkinId).toBe("classic-blue");
  });
});
