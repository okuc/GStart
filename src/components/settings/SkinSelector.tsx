import { useState } from "react";
import { useSkinStore, applySkin, Skin } from "../../stores/skinStore";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import "./SkinSelector.scss";

interface Props {
  onClose: () => void;
}

// Generate a full skin from 2 key colors (accent + background mode)
function deriveColors(accent: string, isDark: boolean) {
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

export default function SkinSelector({ onClose }: Props) {
  const { skins, currentSkinId, setSkin, loadPacks, removePack } = useSkinStore();
  const [showCustom, setShowCustom] = useState(false);
  const [customAccent, setCustomAccent] = useState("#4a90d9");
  const [customDark, setCustomDark] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const handleSelect = (id: string) => {
    setSkin(id);
  };

  const handleApplyCustom = () => {
    const colors = deriveColors(customAccent, customDark);
    const customSkin: Skin = {
      id: "custom",
      name: "自定义",
      source: "custom",
      colors,
    };

    // Update store - deduplicate
    useSkinStore.setState(state => ({
      currentSkinId: "custom",
      skins: [...state.skins.filter(s => s.id !== "custom"), customSkin],
    }));
    applySkin(customSkin);

    // Save to config
    invoke("set_config", { key: "skin", value: "custom" }).catch(() => {});
    invoke("set_config", { key: "custom_skin", value: JSON.stringify({ accent: customAccent, dark: customDark }) }).catch(() => {});
  };

  const currentSkin = skins.find((s) => s.id === currentSkinId) || skins[0];

  /** 导出当前皮肤为 .json 皮肤包 */
  const handleExport = async () => {
    if (!currentSkin) return;
    setBusy(true);
    setMessage(null);
    try {
      const packId = currentSkin.packId
        || (currentSkin.id === "custom" ? "my-custom-skin" : currentSkin.id);
      const text = await invoke<string>("export_skin_text", {
        pack: {
          format: "gstart-skin",
          version: 1,
          id: packId,
          name: currentSkin.name,
          colors: currentSkin.colors,
        },
      });
      const path = await save({
        defaultPath: `${packId}.gstart-skin.json`,
        filters: [{ name: "GStart 皮肤包", extensions: ["json"] }],
      });
      if (path) {
        await writeTextFile(path, text);
        setMessage({ type: "ok", text: "皮肤包已导出" });
      }
    } catch (err) {
      setMessage({ type: "err", text: `导出失败：${err}` });
    } finally {
      setBusy(false);
    }
  };

  /** 从本地文件导入皮肤包 */
  const handleImport = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const picked = await open({
        multiple: false,
        filters: [{ name: "GStart 皮肤包", extensions: ["json"] }],
      });
      if (typeof picked !== "string") return;
      const info = await invoke<{ id: string; name: string }>("import_skin_pack", { path: picked });
      await loadPacks();
      setSkin(`pack:${info.id}`);
      setMessage({ type: "ok", text: `已导入「${info.name}」并应用` });
    } catch (err) {
      setMessage({ type: "err", text: `导入失败：${err}` });
    } finally {
      setBusy(false);
    }
  };

  /** 从链接安装皮肤包 */
  const handleDownload = async () => {
    const url = window.prompt("输入皮肤包链接（http/https，指向一个 .json 皮肤包）", "");
    if (!url) return;
    setBusy(true);
    setMessage(null);
    try {
      const info = await invoke<{ id: string; name: string }>("download_skin_pack", { url });
      await loadPacks();
      setSkin(`pack:${info.id}`);
      setMessage({ type: "ok", text: `已安装「${info.name}」并应用` });
    } catch (err) {
      setMessage({ type: "err", text: `安装失败：${err}` });
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (packId: string, name: string) => {
    if (!window.confirm(`确定删除皮肤包「${name}」？`)) return;
    setBusy(true);
    try {
      await removePack(packId);
      setMessage({ type: "ok", text: `已删除「${name}」` });
    } catch (err) {
      setMessage({ type: "err", text: `删除失败：${err}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="skin-selector-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="skin-selector">
        <div className="skin-header">
          <h3>皮肤管理</h3>
          <button className="close-btn" onClick={onClose}>✕</button>
        </div>
        <div className="skin-list">
          {skins.map((skin) => (
            <div
              key={skin.id}
              className={`skin-item ${currentSkinId === skin.id ? "active" : ""}`}
              onClick={() => handleSelect(skin.id)}
              title={skin.description || (skin.author ? `作者：${skin.author}` : skin.name)}
            >
              <div
                className="skin-preview"
                style={{
                  background: `linear-gradient(135deg, ${skin.colors.titlebarStart}, ${skin.colors.titlebarEnd})`,
                }}
              >
                <div className="preview-content" style={{ background: skin.colors.background }}>
                  <div className="preview-text" style={{ color: skin.colors.text }}>Aa</div>
                </div>
              </div>
              <div className="skin-name">
                {skin.name}
                {skin.source === "pack" && skin.packId && (
                  <button
                    className="skin-remove"
                    title="删除该皮肤包"
                    disabled={busy}
                    onClick={(e) => { e.stopPropagation(); handleRemove(skin.packId!, skin.name); }}
                  >✕</button>
                )}
              </div>
            </div>
          ))}

          {/* Custom skin button */}
          <div
            className={`skin-item custom-skin-item ${currentSkinId === "custom" ? "active" : ""} ${showCustom ? "editing" : ""}`}
            onClick={() => setShowCustom(!showCustom)}
          >
            <div className="skin-preview" style={{ background: `linear-gradient(135deg, ${customAccent}, ${customAccent}cc)` }}>
              <div className="preview-content" style={{ background: customDark ? "#1e1e1e" : "#ffffff" }}>
                <div className="preview-text" style={{ color: customDark ? "#e0e0e0" : "#333333" }}>Aa</div>
              </div>
            </div>
            <div className="skin-name">自定义</div>
          </div>
        </div>

        {showCustom && (
          <div className="custom-skin-editor">
            <div className="custom-row">
              <label>主题色</label>
              <div className="color-input-wrapper">
                <input
                  type="color"
                  value={customAccent}
                  onChange={(e) => setCustomAccent(e.target.value)}
                  className="color-input"
                />
                <span className="color-value">{customAccent}</span>
              </div>
            </div>
            <div className="custom-row">
              <label>模式</label>
              <div className="mode-toggle">
                <button
                  className={!customDark ? "active" : ""}
                  onClick={() => setCustomDark(false)}
                >
                  浅色
                </button>
                <button
                  className={customDark ? "active" : ""}
                  onClick={() => setCustomDark(true)}
                >
                  深色
                </button>
              </div>
            </div>
            <button className="apply-btn" onClick={handleApplyCustom}>应用自定义皮肤</button>
          </div>
        )}

        <div className="skin-footer">
          <div className="skin-actions">
            <button className="skin-action" onClick={handleImport} disabled={busy}>导入皮肤包…</button>
            <button className="skin-action" onClick={handleDownload} disabled={busy}>从链接安装…</button>
            <button className="skin-action" onClick={handleExport} disabled={busy}>导出当前皮肤…</button>
          </div>
          {message && (
            <div className={`skin-msg ${message.type}`}>{message.text}</div>
          )}
          <div className="skin-hint">皮肤包为 .json 文件，存放在 data/skins 目录</div>
        </div>
      </div>
    </div>
  );
}
