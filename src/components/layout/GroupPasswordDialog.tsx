import { useState } from "react";
import { Group, useGroupStore } from "../../stores/groupStore";
import { hashPassword, verifyPassword } from "../../lib/password";
import "./GroupPasswordDialog.scss";
import Icon from "../common/Icon";

interface Props {
  group: Group;
  /** set: 设置/修改密码；unlock: 解锁；remove: 取消密码 */
  mode: "set" | "unlock" | "remove";
  onClose: () => void;
  onSuccess: () => void;
}

const titles: Record<Props["mode"], string> = {
  set: "设置分组密码",
  unlock: "解锁分组",
  remove: "取消分组密码",
};

export default function GroupPasswordDialog({ group, mode, onClose, onSuccess }: Props) {
  const { updateGroup, unlockGroup } = useGroupStore();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError("");
    if (mode === "set") {
      if (password.length < 4) {
        setError("密码至少 4 位");
        return;
      }
      if (password !== confirm) {
        setError("两次输入不一致");
        return;
      }
      setBusy(true);
      try {
        await updateGroup(group.id, { password: await hashPassword(password), isLocked: true });
        unlockGroup(group.id);
        onSuccess();
      } catch (err) {
        setError(String(err));
      } finally {
        setBusy(false);
      }
      return;
    }

    const ok = await verifyPassword(password, group.password || "");
    if (!ok) {
      setError("密码不正确");
      setPassword("");
      return;
    }

    if (mode === "unlock") {
      unlockGroup(group.id);
      onSuccess();
      return;
    }

    setBusy(true);
    try {
      await updateGroup(group.id, { password: undefined, isLocked: false });
      unlockGroup(group.id);
      onSuccess();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="group-pwd-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="group-pwd">
        <div className="group-pwd-title"><Icon name="lock" size={13} /> {titles[mode]}</div>
        <div className="group-pwd-group">分组：{group.name}</div>

        <input
          type="password"
          autoFocus
          value={password}
          placeholder={mode === "set" ? "设置新密码（至少 4 位）" : "输入分组密码"}
          onChange={(e) => { setPassword(e.target.value); setError(""); }}
          onKeyDown={(e) => e.key === "Enter" && (mode === "set" ? submit() : submit())}
        />
        {mode === "set" && (
          <input
            type="password"
            value={confirm}
            placeholder="确认密码"
            onChange={(e) => { setConfirm(e.target.value); setError(""); }}
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
        )}

        {error && <div className="group-pwd-error">{error}</div>}
        {mode === "set" && (
          <div className="group-pwd-hint">密码仅用于本机访问控制，忘记后只能编辑数据库清除。</div>
        )}

        <div className="group-pwd-actions">
          <button onClick={onClose}>取消</button>
          <button className="primary" disabled={busy} onClick={submit}>
            {busy ? "处理中…" : mode === "remove" ? "确认取消密码" : "确定"}
          </button>
        </div>
      </div>
    </div>
  );
}
