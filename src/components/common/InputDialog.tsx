import { useState, useRef, useEffect } from "react";
import "./InputDialog.scss";
import Icon from "./Icon";

interface Props {
  title: string;
  label?: string;
  defaultValue?: string;
  placeholder?: string;
  onConfirm: (value: string) => void;
  onCancel: () => void;
}

export default function InputDialog({ title, label, defaultValue = "", placeholder, onConfirm, onCancel }: Props) {
  const [value, setValue] = useState(defaultValue);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 100);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onCancel]);

  const handleConfirm = () => {
    if (value.trim()) {
      onConfirm(value.trim());
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") handleConfirm();
  };

  return (
    <div className="input-dialog-overlay">
      <div className="input-dialog">
        <div className="input-dialog-header">
          <span>{title}</span>
          <button className="input-dialog-close" onClick={onCancel}><Icon name="x" size={13} /></button>
        </div>
        <div className="input-dialog-body">
          {label && <label className="input-dialog-label">{label}</label>}
          <input
            ref={inputRef}
            type="text"
            className="input-dialog-input"
            value={value}
            placeholder={placeholder}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleKeyDown}
          />
        </div>
        <div className="input-dialog-footer">
          <button className="input-dialog-btn cancel" onClick={onCancel}>取消</button>
          <button className="input-dialog-btn confirm" onClick={handleConfirm}>确定</button>
        </div>
      </div>
    </div>
  );
}
