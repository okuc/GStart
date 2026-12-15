import { useState, useEffect, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./CollectorWidget.scss";
import Icon from "../common/Icon";
import { normalizeItems, searchItems, formatTime, type CollectorItem } from "../../lib/collector";

interface Props {
  onClose: () => void;
}

export default function CollectorWidget({ onClose }: Props) {
  const [items, setItems] = useState<CollectorItem[]>([]);
  const [input, setInput] = useState("");
  const [keyword, setKeyword] = useState("");

  useEffect(() => {
    // 先同步恢复旧数据，避免异步配置读取造成首帧闪烁。
    const saved = localStorage.getItem("collector_items");
    if (saved) {
      try { setItems(normalizeItems(JSON.parse(saved))); } catch {}
    }
    // 后端配置是便携版的数据源；若存在则覆盖本地缓存。
    (async () => {
      try {
        const raw = await invoke<string | null>("get_config", { key: "collector_items" });
        if (typeof raw === "string") setItems(normalizeItems(JSON.parse(raw)));
      } catch {}
    })();
  }, []);

  const saveItems = (newItems: CollectorItem[]) => {
    setItems(newItems);
    const value = JSON.stringify(newItems);
    localStorage.setItem("collector_items", value);
    invoke("set_config", { key: "collector_items", value }).catch(() => {});
  };

  const handleAdd = () => {
    if (!input.trim()) return;
    const item: CollectorItem = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: input.trim(), createdAt: Date.now() };
    saveItems([item, ...items]);
    setInput("");
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        const item: CollectorItem = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text, createdAt: Date.now() };
        saveItems([item, ...items]);
      }
    } catch {}
  };

  const handleDelete = (id: string) => saveItems(items.filter((i) => i.id !== id));

  const handleCopy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); } catch {}
  };

  const handleClear = () => {
    if (confirm("确定清空所有收集内容？")) saveItems([]);
  };

  const visible = useMemo(() => searchItems(items, keyword), [items, keyword]);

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
        {items.length > 0 && (
          <div className="collector-search">
            <Icon name="search" size={12} />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索已收集内容..."
            />
            {keyword && <button title="清除搜索" onClick={() => setKeyword("")}><Icon name="x" size={11} /></button>}
          </div>
        )}
        <div className="collector-list">
          {visible.length === 0 ? (
            <div className="collector-empty">{keyword ? "没有匹配的内容" : "暂无收集内容"}</div>
          ) : (
            visible.map((item) => (
              <div key={item.id} className="collector-item">
                <div className="collector-text" title={item.text}>
                  {item.text.length > 100 ? item.text.slice(0, 100) + "..." : item.text}
                </div>
                <div className="collector-item-meta">
                  <span className="collector-time">{formatTime(item.createdAt)}</span>
                  <div className="collector-item-actions">
                    <button onClick={() => handleCopy(item.text)} title="复制"><Icon name="clipboard" size={12} /></button>
                    <button onClick={() => handleDelete(item.id)} title="删除"><Icon name="x" size={12} /></button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
