import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./BackupDialog.scss";

interface Props {
  onClose: () => void;
}

interface BackupInfo {
  name: string;
  path: string;
  size: number;
  modified: number;
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(seconds: number) {
  if (!seconds) return "-";
  const d = new Date(seconds * 1000);
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function BackupDialog({ onClose }: Props) {
  const [items, setItems] = useState<BackupInfo[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      setItems(await invoke<BackupInfo[]>("list_backups"));
      setError("");
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const handleRestore = async (item: BackupInfo) => {
    if (!confirm(`恢复备份「${item.name}」？\n当前数据会被覆盖，程序将自动重启。`)) return;
    try {
      await invoke("restore_backup", { path: item.path });
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <div className="backup-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="backup-dialog">
        <div className="backup-header">
          <span>备份与恢复</span>
          <button onClick={onClose}>✕</button>
        </div>
        <div className="backup-list">
          {loading && <div className="backup-empty">读取中…</div>}
          {!loading && items.length === 0 && (
            <div className="backup-empty">暂无备份。开启自动备份后，每次启动会保留当天的数据快照。</div>
          )}
          {!loading && items.map((item) => (
            <div key={item.path} className="backup-item">
              <div className="backup-main">
                <span className="backup-name">{item.name}</span>
                <span className="backup-meta">{formatTime(item.modified)} · {formatSize(item.size)}</span>
              </div>
              <button onClick={() => handleRestore(item)}>恢复</button>
            </div>
          ))}
        </div>
        {error && <div className="backup-error">{error}</div>}
        <div className="backup-footer">
          <span className="backup-hint">最多保留最近 7 份，恢复后程序会自动重启</span>
          <button onClick={load}>刷新</button>
        </div>
      </div>
    </div>
  );
}
