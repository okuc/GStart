import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./NotepadWidget.scss";
import Icon from "../common/Icon";

interface Props {
  onClose: () => void;
}

export default function NotepadWidget({ onClose }: Props) {
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState(true);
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

  return (
    <div className="notepad-overlay" onClick={onClose}>
      <div className="notepad-widget" onClick={(e) => e.stopPropagation()}>
        <div className="notepad-header">
          <h3>记事本</h3>
          <div className="notepad-actions">
            <button className="save-btn" onClick={handleSave} disabled={saved}>
              {saved ? "已保存" : "保存"}
            </button>
            <button className="close-btn" aria-label="关闭" onClick={onClose}><Icon name="x" size={13} /></button>
          </div>
        </div>
        <textarea
          className="notepad-content"
          value={note}
          onChange={handleChange}
          placeholder="在此输入笔记..."
          spellCheck={false}
        />
      </div>
    </div>
  );
}
