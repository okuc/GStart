import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import "./PluginManager.scss";

interface Props {
  onClose: () => void;
}

interface PluginInfo {
  id: string;
  name: string;
  description: string;
  icon: string;
  enabled: boolean;
  type: "builtin" | "external";
}

const builtinPlugins: PluginInfo[] = [
  {
    id: "weather",
    name: "天气预报",
    description: "实时天气与未来预报，支持多城市切换与离线缓存",
    icon: "🌤️",
    enabled: true,
    type: "builtin",
  },
  {
    id: "calendar",
    name: "日历",
    description: "农历、节气、法定节假日与调休，标注当日计划任务",
    icon: "📅",
    enabled: true,
    type: "builtin",
  },
  {
    id: "collector",
    name: "收集面板",
    description: "收集文本片段，支持时间戳、搜索与剪贴板粘贴",
    icon: "📋",
    enabled: true,
    type: "builtin",
  },
  {
    id: "notepad",
    name: "记事本",
    description: "支持 Markdown 编辑与预览，自动保存，字数统计",
    icon: "📝",
    enabled: true,
    type: "builtin",
  },
];

export default function PluginManager({ onClose }: Props) {
  const [plugins, setPlugins] = useState<PluginInfo[]>(builtinPlugins);
  const [pluginStates, setPluginStates] = useState<Record<string, boolean>>({});

  useEffect(() => {
    // Load plugin states from config
    const loadPluginStates = async () => {
      try {
        const states = await invoke<string | null>("get_config", {
          key: "plugin_states",
        });
        if (states) {
          const parsed = JSON.parse(states);
          setPluginStates(parsed);
          // Update plugin enabled states
          setPlugins((prev) =>
            prev.map((p) => ({
              ...p,
              enabled: parsed[p.id] !== false,
            }))
          );
        }
      } catch {}
    };
    loadPluginStates();
  }, []);

  const handleToggle = async (pluginId: string) => {
    const newState = !plugins.find((p) => p.id === pluginId)?.enabled;
    const newStates = { ...pluginStates, [pluginId]: newState };
    setPluginStates(newStates);

    // Update local state
    setPlugins((prev) =>
      prev.map((p) => (p.id === pluginId ? { ...p, enabled: newState } : p))
    );

    // Save to config
    try {
      await invoke("set_config", {
        key: "plugin_states",
        value: JSON.stringify(newStates),
      });
      await emit("plugin-states-changed", newStates);
    } catch {}
  };

  return (
    <div className="plugin-overlay" onClick={onClose}>
      <div className="plugin-manager" onClick={(e) => e.stopPropagation()}>
        <div className="plugin-header">
          <h3>插件管理</h3>
          <button className="close-btn" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="plugin-list">
          {plugins.map((plugin) => (
            <div key={plugin.id} className="plugin-item">
              <div className="plugin-icon">{plugin.icon}</div>
              <div className="plugin-info">
                <div className="plugin-name">{plugin.name}</div>
                <div className="plugin-desc">{plugin.description}</div>
              </div>
              <div className="plugin-actions">
                <span className="plugin-type">
                  {plugin.type === "builtin" ? "内置" : "外部"}
                </span>
                <label className="plugin-toggle">
                  <input
                    type="checkbox"
                    checked={plugin.enabled}
                    onChange={() => handleToggle(plugin.id)}
                  />
                  <span className="toggle-slider"></span>
                </label>
              </div>
            </div>
          ))}
        </div>
        <div className="plugin-footer">
          <div className="plugin-note">
            以上为内置插件，可在主面板底部工具条开关；关闭后对应按钮将隐藏
          </div>
        </div>
      </div>
    </div>
  );
}
