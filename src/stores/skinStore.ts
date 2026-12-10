import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";

export interface Skin {
  id: string;
  name: string;
  /** builtin=内置；custom=自定义配色；pack=导入的皮肤包 */
  source?: "builtin" | "custom" | "pack";
  author?: string;
  description?: string;
  /** source=pack 时对应 data/skins 下的皮肤包 id */
  packId?: string;
  colors: {
    titlebarStart: string;
    titlebarEnd: string;
    titlebarText: string;
    background: string;
    backgroundSecondary: string;
    text: string;
    textSecondary: string;
    border: string;
    accent: string;
    hover: string;
    selected: string;
    scrollbar: string;
    scrollbarThumb: string;
    tabActive: string;
    tabInactive: string;
    groupHeader: string;
    shortcutHover: string;
    menuBg: string;
    menuHover: string;
  };
}

const builtinSkins: Skin[] = [
  {
    id: "classic-blue",
    name: "经典蓝",
    colors: {
      titlebarStart: "#4a90d9",
      titlebarEnd: "#357abd",
      titlebarText: "#ffffff",
      background: "#ffffff",
      backgroundSecondary: "#f5f7fa",
      text: "#333333",
      textSecondary: "#666666",
      border: "#e0e0e0",
      accent: "#4a90d9",
      hover: "#e8f0fe",
      selected: "#d0e0f5",
      scrollbar: "#f0f0f0",
      scrollbarThumb: "#c0c0c0",
      tabActive: "#4a90d9",
      tabInactive: "#888888",
      groupHeader: "#f0f4f8",
      shortcutHover: "#e8f0fe",
      menuBg: "#ffffff",
      menuHover: "#e8f0fe",
    },
  },
  {
    id: "dark",
    name: "暗黑",
    colors: {
      titlebarStart: "#2d2d2d",
      titlebarEnd: "#1a1a1a",
      titlebarText: "#e0e0e0",
      background: "#1e1e1e",
      backgroundSecondary: "#252525",
      text: "#e0e0e0",
      textSecondary: "#a0a0a0",
      border: "#3a3a3a",
      accent: "#4a90d9",
      hover: "#333333",
      selected: "#3a3a5a",
      scrollbar: "#2a2a2a",
      scrollbarThumb: "#555555",
      tabActive: "#4a90d9",
      tabInactive: "#666666",
      groupHeader: "#2a2a2a",
      shortcutHover: "#333344",
      menuBg: "#2a2a2a",
      menuHover: "#3a3a3a",
    },
  },
  {
    id: "green",
    name: "护眼绿",
    colors: {
      titlebarStart: "#4caf50",
      titlebarEnd: "#388e3c",
      titlebarText: "#ffffff",
      background: "#f0f7f0",
      backgroundSecondary: "#e8f5e8",
      text: "#2e4a2e",
      textSecondary: "#5a7a5a",
      border: "#c8e6c9",
      accent: "#4caf50",
      hover: "#d7f0d7",
      selected: "#b8e0b8",
      scrollbar: "#e0f0e0",
      scrollbarThumb: "#a0c8a0",
      tabActive: "#4caf50",
      tabInactive: "#7a9a7a",
      groupHeader: "#e0f2e0",
      shortcutHover: "#d0ecd0",
      menuBg: "#f5faf5",
      menuHover: "#d7f0d7",
    },
  },
  {
    id: "pink",
    name: "樱花粉",
    colors: {
      titlebarStart: "#e91e63",
      titlebarEnd: "#c2185b",
      titlebarText: "#ffffff",
      background: "#fff5f7",
      backgroundSecondary: "#fce4ec",
      text: "#4a2030",
      textSecondary: "#8a5060",
      border: "#f8bbd0",
      accent: "#e91e63",
      hover: "#fce4ec",
      selected: "#f8bbd0",
      scrollbar: "#fde8ee",
      scrollbarThumb: "#e0a0b0",
      tabActive: "#e91e63",
      tabInactive: "#b07080",
      groupHeader: "#fde8ee",
      shortcutHover: "#f8d0d8",
      menuBg: "#fff5f7",
      menuHover: "#fce4ec",
    },
  },
  {
    id: "purple",
    name: "优雅紫",
    colors: {
      titlebarStart: "#7b1fa2",
      titlebarEnd: "#6a1b9a",
      titlebarText: "#ffffff",
      background: "#f5f0f8",
      backgroundSecondary: "#ede7f6",
      text: "#2e1a4a",
      textSecondary: "#6a5080",
      border: "#d1c4e9",
      accent: "#7b1fa2",
      hover: "#ede7f6",
      selected: "#d1c4e9",
      scrollbar: "#ece8f0",
      scrollbarThumb: "#b0a0c8",
      tabActive: "#7b1fa2",
      tabInactive: "#8a70a0",
      groupHeader: "#ece0f4",
      shortcutHover: "#e0d0f0",
      menuBg: "#f8f0fc",
      menuHover: "#ede7f6",
    },
  },
];

interface SkinState {
  currentSkinId: string;
  skins: Skin[];
  setSkin: (id: string) => void;
  getCurrentSkin: () => Skin;
  /** 加载 `data/skins` 下的皮肤包（重复调用是幂等的） */
  loadPacks: () => Promise<void>;
  /** 删除已安装的皮肤包，并同步列表 */
  removePack: (packId: string) => Promise<void>;
}

export const useSkinStore = create<SkinState>((set, get) => ({
  currentSkinId: "classic-blue",
  skins: builtinSkins,

  setSkin: (id) => {
    set({ currentSkinId: id });
    // Apply skin to document
    applySkin(get().skins.find((s) => s.id === id) || builtinSkins[0]);
    // Save to config
    invoke("set_config", { key: "skin", value: id }).catch(() => {});
  },

  getCurrentSkin: () => {
    const { currentSkinId, skins } = get();
    return skins.find((s) => s.id === currentSkinId) || skins[0];
  },

  loadPacks: async () => {
    try {
      const packs = await invoke<SkinPackInfo[]>("list_skin_packs");
      const loaded: Skin[] = packs.map((p) => ({
        id: `pack:${p.id}`,
        name: p.name,
        source: "pack",
        author: p.author ?? undefined,
        description: p.description ?? undefined,
        packId: p.id,
        colors: p.colors as Skin["colors"],
      }));
      // 保留内置与自定义，替换掉上一次加载的包
      set((state) => ({
        skins: [...state.skins.filter((s) => s.source !== "pack"), ...loaded],
      }));
    } catch {
      // 皮肤包目录不可用时不影响内置皮肤
    }
  },

  removePack: async (packId) => {
    await invoke("delete_skin_pack", { id: packId });
    const state = get();
    const removedCurrent = state.currentSkinId === `pack:${packId}`;
    set({
      skins: state.skins.filter((s) => s.packId !== packId),
      ...(removedCurrent ? { currentSkinId: "classic-blue" } : {}),
    });
    if (removedCurrent) {
      applySkin(builtinSkins[0]);
      invoke("set_config", { key: "skin", value: "classic-blue" }).catch(() => {});
    }
  },
}));

export interface SkinPackInfo {
  id: string;
  name: string;
  author?: string | null;
  description?: string | null;
  colors: Record<string, string>;
  path: string;
}

export function applySkin(skin: Skin) {
  const root = document.documentElement;
  const c = skin.colors;
  // Titlebar
  root.style.setProperty("--titlebar-start", c.titlebarStart);
  root.style.setProperty("--titlebar-end", c.titlebarEnd);
  root.style.setProperty("--titlebar-text", c.titlebarText);
  root.style.setProperty("--titlebar-bg", `linear-gradient(135deg, ${c.titlebarStart} 0%, ${c.titlebarEnd} 100%)`);
  // Long names (used by GroupPanel, ShortcutItem, MainWindow, TitleBar SCSS)
  root.style.setProperty("--bg-primary", c.background);
  root.style.setProperty("--bg-secondary", c.backgroundSecondary);
  root.style.setProperty("--text-primary", c.text);
  root.style.setProperty("--text-secondary", c.textSecondary);
  root.style.setProperty("--border-color", c.border);
  root.style.setProperty("--primary-color", c.accent);
  root.style.setProperty("--primary-hover", c.titlebarEnd);
  root.style.setProperty("--hover-bg", c.hover);
  root.style.setProperty("--active-bg", c.selected);
  // Short names (used by SkinSelector, LockScreen, plugin dialog SCSS)
  root.style.setProperty("--bg", c.background);
  root.style.setProperty("--text", c.text);
  root.style.setProperty("--border", c.border);
  root.style.setProperty("--accent", c.accent);
  root.style.setProperty("--hover", c.hover);
  root.style.setProperty("--selected", c.selected);
  // Others
  root.style.setProperty("--scrollbar", c.scrollbar);
  root.style.setProperty("--scrollbar-thumb", c.scrollbarThumb);
  root.style.setProperty("--tab-active", c.tabActive);
  root.style.setProperty("--tab-inactive", c.tabInactive);
  root.style.setProperty("--group-header", c.groupHeader);
  root.style.setProperty("--shortcut-hover", c.shortcutHover);
  root.style.setProperty("--menu-bg", c.menuBg);
  root.style.setProperty("--menu-hover", c.menuHover);
}

let skinInitialized = false;

export function initSkin() {
  if (skinInitialized) return;
  skinInitialized = true;
  // 无论当前用的是哪种皮肤，都先把本地皮肤包灌进列表，选择器才有内容可展示
  useSkinStore.getState().loadPacks().catch(() => {});
  invoke<string | null>("get_config", { key: "skin" }).then((val) => {
      if (val === "custom") {
        // Load custom skin colors from config
        invoke<string | null>("get_config", { key: "custom_skin" }).then((json) => {
          if (json) {
            try {
              const { accent, dark } = JSON.parse(json);
              const colors = deriveSkinColors(accent, dark);
              const customSkin: Skin = { id: "custom", name: "自定义", colors };
              const state = useSkinStore.getState();
              // Don't add if custom skin with same accent already exists
              const exists = state.skins.find(s => s.id === "custom" && s.colors.accent === accent);
              if (!exists) {
                useSkinStore.setState({
                  currentSkinId: "custom",
                  skins: [...state.skins.filter(s => s.id !== "custom"), customSkin],
                });
              } else {
                useSkinStore.setState({ currentSkinId: "custom" });
              }
              applySkin(customSkin);
            } catch {
              applySkin(builtinSkins[0]);
            }
          } else {
            applySkin(builtinSkins[0]);
          }
        }).catch(() => applySkin(builtinSkins[0]));
      } else if (val) {
        useSkinStore.setState({ currentSkinId: val });
        if (val.startsWith("pack:")) {
          // 皮肤包：先把包加载进列表，再按 id 应用；找不到就退回内置皮肤
          useSkinStore
            .getState()
            .loadPacks()
            .then(() => {
              const skin = useSkinStore.getState().skins.find((s) => s.id === val);
              applySkin(skin || builtinSkins[0]);
            })
            .catch(() => applySkin(builtinSkins[0]));
        } else {
          const skin = builtinSkins.find((s) => s.id === val) || builtinSkins[0];
          applySkin(skin);
        }
      } else {
        // 没存过皮肤时也要把皮肤包列表准备好，供选择器展示
        useSkinStore.getState().loadPacks().catch(() => {});
      }
    }).catch(() => {});
}

// Same derive function as in SkinSelector, but for init
function deriveSkinColors(accent: string, isDark: boolean) {
  const hexToRgb = (hex: string) => {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return { r, g, b };
  };

  const rgbToHex = (r: number, g: number, b: number) =>
    "#" + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");

  const lighten = (hex: string, amount: number) => {
    const { r, g, b } = hexToRgb(hex);
    return rgbToHex(r + (255 - r) * amount, g + (255 - g) * amount, b + (255 - b) * amount);
  };

  const darken = (hex: string, amount: number) => {
    const { r, g, b } = hexToRgb(hex);
    return rgbToHex(r * (1 - amount), g * (1 - amount), b * (1 - amount));
  };

  if (isDark) {
    return {
      titlebarStart: accent,
      titlebarEnd: darken(accent, 0.2),
      titlebarText: "#ffffff",
      background: "#1e1e1e",
      backgroundSecondary: "#252525",
      text: "#e0e0e0",
      textSecondary: "#a0a0a0",
      border: "#3a3a3a",
      accent,
      hover: "#333333",
      selected: lighten(accent, 0.15),
      scrollbar: "#2a2a2a",
      scrollbarThumb: "#555555",
      tabActive: accent,
      tabInactive: "#666666",
      groupHeader: "#2a2a2a",
      shortcutHover: lighten(accent, 0.08),
      menuBg: "#2a2a2a",
      menuHover: "#3a3a3a",
    };
  } else {
    return {
      titlebarStart: accent,
      titlebarEnd: darken(accent, 0.15),
      titlebarText: "#ffffff",
      background: "#ffffff",
      backgroundSecondary: "#f5f7fa",
      text: "#333333",
      textSecondary: "#666666",
      border: "#e0e0e0",
      accent,
      hover: lighten(accent, 0.85),
      selected: lighten(accent, 0.7),
      scrollbar: "#f0f0f0",
      scrollbarThumb: "#c0c0c0",
      tabActive: accent,
      tabInactive: "#888888",
      groupHeader: lighten(accent, 0.92),
      shortcutHover: lighten(accent, 0.88),
      menuBg: "#ffffff",
      menuHover: lighten(accent, 0.9),
    };
  }
}
