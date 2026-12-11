import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { hashPassword, verifyPassword } from "../../lib/password";
import "./LockScreen.scss";
import Icon from "../common/Icon";

interface Props {
  onUnlock: () => void;
  /** auto: 有密码就锁屏；setup: 强制进入「设置密码」模式（从设置里进来） */
  mode?: "auto" | "setup";
}

export default function LockScreen({ onUnlock, mode = "auto" }: Props) {
  const [password, setPassword] = useState("");
  const [storedPassword, setStoredPassword] = useState("");
  const [error, setError] = useState("");
  const [isSetting, setIsSetting] = useState(mode === "setup");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  useEffect(() => {
    invoke<string | null>("get_config", { key: "lock_password" })
      .then((val) => {
        if (val) {
          setStoredPassword(val);
        } else {
          setIsSetting(true);
        }
      })
      .catch(() => setIsSetting(true));
  }, []);

  const handleUnlock = async () => {
    if (await verifyPassword(password, storedPassword)) {
      onUnlock();
    } else {
      setError("密码错误");
      setPassword("");
    }
  };

  const handleSetPassword = async () => {
    if (password.length < 4) {
      setError("密码至少4位");
      return;
    }
    if (password !== confirmPassword) {
      setError("两次密码不一致");
      return;
    }
    try {
      const value = await hashPassword(password);
      await invoke("set_config", { key: "lock_password", value });
      onUnlock();
    } catch {
      setError("设置失败");
    }
  };

  const handleClearPassword = async () => {
    try {
      await invoke("set_config", { key: "lock_password", value: "" });
      onUnlock();
    } catch {
      setError("取消失败");
    }
  };

  return (
    <div className="lock-screen">
      <div className="lock-box">
        <div className="lock-icon"><Icon name="lock" size={44} strokeWidth={1.3} /></div>
        <h3>{isSetting ? "设置程序锁密码" : "程序已锁定"}</h3>
        <input
          type="password"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setError(""); }}
          onKeyDown={(e) => e.key === "Enter" && (isSetting ? handleSetPassword() : handleUnlock())}
          placeholder="输入密码"
          autoFocus
        />
        {isSetting && (
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => { setConfirmPassword(e.target.value); setError(""); }}
            onKeyDown={(e) => e.key === "Enter" && handleSetPassword()}
            placeholder="确认密码"
          />
        )}
        {error && <div className="lock-error">{error}</div>}
        <button onClick={isSetting ? handleSetPassword : handleUnlock}>
          {isSetting ? "设置" : "解锁"}
        </button>
        {isSetting && (
          <button className="btn-cancel-setup" onClick={onUnlock}>取消</button>
        )}

        {!isSetting && !showClearConfirm && (
          <button className="btn-clear" onClick={() => setShowClearConfirm(true)}>
            取消锁定密码
          </button>
        )}
        {showClearConfirm && (
          <div className="clear-confirm">
            <span>需要先输入当前密码才能取消锁定</span>
            <div className="clear-actions">
              <button className="btn-confirm" onClick={async () => {
                if (await verifyPassword(password, storedPassword)) {
                  handleClearPassword();
                } else {
                  setError("密码不正确");
                }
              }}>确认取消</button>
              <button className="btn-cancel" onClick={() => setShowClearConfirm(false)}>返回</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
