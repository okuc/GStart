import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Icon from "../common/Icon";
import "./AboutDialog.scss";

interface Props {
  onClose: () => void;
}

interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  notes?: string;
  url?: string;
  mandatory: boolean;
  source?: string;
}

export default function AboutDialog({ onClose }: Props) {
  const [version, setVersion] = useState("1.4.4");
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    // 版本号以编译进二进制的为准，避免界面上写死的数字跟版本走偏
    invoke<string>("app_version")
      .then((v) => { if (v) setVersion(v); })
      .catch(() => {});
  }, []);

  const handleCheck = async () => {
    setChecking(true);
    setError("");
    setResult(null);
    try {
      const manifestUrl = await invoke<string | null>("get_config", { key: "updateManifestUrl" });
      const r = await invoke<UpdateCheckResult>("check_update", { manifestUrl: manifestUrl || null });
      setResult(r);
    } catch (err) {
      setError(String(err));
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="about-overlay" onClick={onClose}>
      <div className="about-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="about-header">
          <h3>关于 极速启动</h3>
          <button className="close-btn" aria-label="关闭" onClick={onClose}><Icon name="x" size={14} /></button>
        </div>
        <div className="about-body">
          <div className="about-logo"><Icon name="zap" size={40} strokeWidth={1.3} /></div>
          <div className="about-title">极速启动</div>
          <div className="about-subtitle">GStart - 桌面快速启动工具</div>
          <div className="about-version">版本 {version}</div>
          <div className="about-desc">
            基于 Tauri 2 + React + TypeScript 构建<br />
            支持导入 VStart 5.x（音速启动）数据<br />
            独立开源项目，与 VStart 官方无关联
          </div>
          <div className="about-features">
            <div className="feature-item"><Icon name="monitor" size={13} /> 快捷方式管理</div>
            <div className="feature-item"><Icon name="folder" size={13} /> 分组管理</div>
            <div className="feature-item"><Icon name="palette" size={13} /> 皮肤系统</div>
            <div className="feature-item"><Icon name="keyboard" size={13} /> 全局热键</div>
            <div className="feature-item"><Icon name="lock" size={13} /> 程序锁定</div>
            <div className="feature-item"><Icon name="clock" size={13} /> 计划任务</div>
            <div className="feature-item"><Icon name="sunCloud" size={13} /> 天气日历</div>
            <div className="feature-item"><Icon name="note" size={13} /> 记事本</div>
          </div>

          <div className="about-update">
            <button className="update-btn" onClick={handleCheck} disabled={checking}>
              {checking ? "检查中..." : "检查更新"}
            </button>
            {error && <div className="update-msg err">{error}</div>}
            {result && !error && (
              result.hasUpdate ? (
                <div className="update-msg ok">
                  发现新版本 {result.latestVersion}
                  {result.source && <span className="update-source">（{result.source}）</span>}
                  {result.notes && <div className="update-notes">{result.notes}</div>}
                  {result.url && (
                    <div className="update-notes">
                      <a href={result.url} target="_blank" rel="noreferrer">前往下载</a>
                    </div>
                  )}
                </div>
              ) : (
                <div className="update-msg ok">
                  已是最新版本（{result.latestVersion}）
                  {result.source && <span className="update-source"> 来源：{result.source}</span>}
                </div>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
