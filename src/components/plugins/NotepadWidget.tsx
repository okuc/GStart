import { useState, useEffect, useRef, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./NotepadWidget.scss";
import Icon from "../common/Icon";
import { renderMarkdown, countWords } from "../../lib/markdown";

interface Props {
  onClose: () => void;
}

type Mode = "edit" | "preview";

export default function NotepadWidget({ onClose }: Props) {
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState(true);
  const [mode, setMode] = useState<Mode>("edit");
  const stateRef = useRef({ note, saved });
  stateRef.current = { note, saved };

  useEffect(() => {
    invoke<string | null>("get_config", { key: "notepad_content" })
      .then((val) => { if (val) setNote(val); })
      .catch(() => {});
    // 关闭窗口时若还有未保存内容，自动持久化，避免丢失。
    return () => {
      const { note: pending, saved: alreadySaved } = stateRef.current;
      if (!alreadySaved) {
        invoke("set_config", { key: "notepad_content", value: pending }).catch(() => {});
      }
    };
  }, []);

  const handleSave = async () => {
    try {
      await invoke("set_config", { key: "notepad_content", value: note });
      setSaved(true);
    } catch {}
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setNote(e.target.value);
    setSaved(false);
  };

  const words = useMemo(() => countWords(note), [note]);
  const html = useMemo(() => (mode === "preview" ? renderMarkdown(note) : ""), [mode, note]);

  return (
    <div className="notepad-overlay" onClick={onClose}>
      <div className="notepad-widget" onClick={(e) => e.stopPropagation()}>
        <div className="notepad-header">
          <h3>记事本</h3>
          <div className="notepad-actions">
            <div className="mode-switch" role="tablist" aria-label="编辑模式">
              <button
                role="tab"
                aria-selected={mode === "edit"}
                className={mode === "edit" ? "active" : ""}
                onClick={() => setMode("edit")}
              >编辑</button>
              <button
                role="tab"
                aria-selected={mode === "preview"}
                className={mode === "preview" ? "active" : ""}
                onClick={() => setMode("preview")}
              >预览</button>
            </div>
            <button className="save-btn" onClick={handleSave} disabled={saved}>
              {saved ? "已保存" : "保存"}
            </button>
            <button className="close-btn" aria-label="关闭" onClick={onClose}><Icon name="x" size={13} /></button>
          </div>
        </div>
        {mode === "edit" ? (
          <textarea
            className="notepad-content"
            value={note}
            onChange={handleChange}
            placeholder="在此输入笔记..."
            spellCheck={false}
          />
        ) : (
          <div className="notepad-preview markdown-body" dangerouslySetInnerHTML={{ __html: html || "<p class='md-empty'>暂无内容</p>" }} />
        )}
        <div className="notepad-footer">
          <span>{mode === "preview" ? "预览模式（Markdown 已净化渲染）" : "支持 Markdown 语法"}</span>
          <span>{words} 字</span>
        </div>
      </div>
    </div>
  );
}
