import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./CollectorWidget.scss";
import Icon from "../common/Icon";

interface Props {
  onClose: () => void;
}

export default function CollectorWidget({ onClose }: Props) {
  const [items, setItems] = useState<string[]>([]);
  const [input, setInput] = useState("");

  useEffect(() => {
    // 先同步恢复旧数据，避免异步配置读取造成首帧闪烁。
    const saved = localStorage.getItem("collector_items");
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setItems(parsed);
      } catch {}
    }
    // 后端配置是便携版的数据源；若存在则覆盖本地缓存。
    (async () => {
      try {
        const raw = await invoke<string | null>("get_config", { key: "collector_items" });
        if (typeof raw === "string") {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) setItems(parsed);
        }
      } catch {}
    })();
  }, []);

  const saveItems = (newItems: string[]) => {
    setItems(newItems);
    const value = JSON.stringify(newItems);
    localStorage.setItem("collector_items", value);
    invoke("set_config", { key: "collector_items", value }).catch(() => {});
  };

  const handleAdd = () => {
    if (!input.trim()) return;
    saveItems([input.trim(), ...items]);
    setInput("");
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        saveItems([text, ...items]);
      }
    } catch {}
  };

  const handleDelete = (index: number) => {
    saveItems(items.filter((_, i) => i !== index));
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {}
  };

  const handleClear = () => {
    if (confirm("确定清空所有收集内容？")) {
      saveItems([]);
    }
  };

  return (
    <div className="collector-overlay" onClick={onClose}>
      <div className="collector-widget" onClick={(e) => e.stopPropagation()}>
        <div className="collector-header">
          <h3>收集面板</h3>
          <div className="collector-actions">
            <button onClick={handlePaste} title="从剪贴板粘贴"><Icon name="clipboard" size={13} /> 粘贴</button>
            <button onClick={handleClear} title="清空"><Icon name="trash" size={13} /> 清空</button>
            <button className="close-btn" aria-label="关闭" onClick={onClose}><Icon name="x" size={13} /></button>
          </div>
        </div>
        <div className="collector-input">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleAdd()}
            placeholder="输入内容后回车添加..."
          />
          <button onClick={handleAdd}>添加</button>
        </div>
        <div className="collector-list">
          {items.length === 0 ? (
            <div className="collector-empty">暂无收集内容</div>
          ) : (
            items.map((item, index) => (
              <div key={index} className="collector-item">
                <div className="collector-text" title={item}>
                  {item.length > 100 ? item.slice(0, 100) + "..." : item}
                </div>
                <div className="collector-item-actions">
                  <button onClick={() => handleCopy(item)} title="复制"><Icon name="clipboard" size={12} /></button>
                  <button onClick={() => handleDelete(index)} title="删除"><Icon name="x" size={12} /></button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
