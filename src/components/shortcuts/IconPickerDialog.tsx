import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./IconPickerDialog.scss";

interface Props {
  path: string;
  onPick: (dataUrl: string) => void;
  onClose: () => void;
}

/** 单个程序最多展示 64 个图标，避免超大 DLL 一次抽干 */
const MAX_ICONS = 64;

export default function IconPickerDialog({ path, onPick, onClose }: Props) {
  const [icons, setIcons] = useState<string[]>([]);
  const [status, setStatus] = useState("正在读取图标…");
  const [total, setTotal] = useState(0);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        // 相对目标（./）交给后端按候选基准目录解析；绝对路径原样返回。
        const realPath = await invoke<string>("resolve_target_path", { target: path });
        const count = await invoke<number>("count_file_icons", { path: realPath });
        if (cancelled) return;
        setTotal(count);
        setStatus(`共 ${count} 个图标，已加载 0 个`);

        const limit = Math.min(count, MAX_ICONS);
        for (let i = 0; i < limit; i++) {
          if (cancelled) return;
          try {
            const url = await invoke<string>("extract_file_icon", { path: realPath, index: i });
            if (cancelled) return;
            setIcons((prev) => [...prev, url]);
            setStatus(`共 ${count} 个图标，已加载 ${i + 1} 个`);
          } catch {
            // 个别序号损坏时跳过，不影响其余图标
          }
        }
        if (!cancelled) {
          setStatus(count > MAX_ICONS ? `共 ${count} 个，仅显示前 ${MAX_ICONS} 个` : `共 ${count} 个图标`);
        }
      } catch (err) {
        if (!cancelled) setStatus(String(err));
      }
    })();

    return () => { cancelled = true; };
  }, [path]);

  return (
    <div className="icon-picker-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="icon-picker">
        <div className="icon-picker-header">
          <span>选择图标</span>
          <button onClick={onClose}>✕</button>
        </div>
        <div className="icon-picker-path" title={path}>{path}</div>
        <div className="icon-picker-grid">
          {icons.map((url, index) => (
            <button
              key={index}
              className="icon-picker-item"
              title={`第 ${index + 1} 个图标`}
              onClick={() => { onPick(url); onClose(); }}
            >
              <img src={url} alt={`icon-${index}`} />
            </button>
          ))}
          {icons.length === 0 && <div className="icon-picker-empty">暂无可显示图标</div>}
        </div>
        <div className="icon-picker-footer">
          <span>{status}</span>
          {total > MAX_ICONS && <span className="icon-picker-hint">可先用「自动提取」取默认图标</span>}
        </div>
      </div>
    </div>
  );
}
