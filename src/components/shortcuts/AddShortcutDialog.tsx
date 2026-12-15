import { Shortcut, useShortcutStore } from "../../stores/shortcutStore";
import { notifyError } from "../../lib/toast";
import ShortcutEditDialog from "./ShortcutEditDialog";

interface Props {
  /** 新条目落到哪个分组 */
  groupId: string;
  onClose: () => void;
  onAdded?: () => void;
}

/** 新建条目：复用编辑表单，但走 create 模式并调用 addShortcut 入库。 */
export default function AddShortcutDialog({ groupId, onClose, onAdded }: Props) {
  const addShortcut = useShortcutStore((state) => state.addShortcut);
  const blank: Shortcut = {
    id: "",
    name: "",
    target: "",
    shortcutType: "application",
    groupId,
    runType: "normal",
    sortOrder: 0,
    useCount: 0,
    createdAt: Date.now(),
  };

  return (
    <ShortcutEditDialog
      shortcut={blank}
      mode="create"
      onClose={onClose}
      onSave={async (updates) => {
        if (!updates.name?.trim() || !updates.target?.trim()) return;
        try {
          await addShortcut({
            name: updates.name.trim(),
            target: updates.target.trim(),
            shortcutType: updates.shortcutType ?? "application",
            groupId,
            runType: updates.runType ?? "normal",
            iconPath: updates.iconPath,
            iconCache: updates.iconCache,
            args: updates.args,
            workDir: updates.workDir,
            note: updates.note,
            loginMode: updates.loginMode,
            loginUser: updates.loginUser,
            loginPassword: updates.loginPassword,
          });
          onAdded?.();
          onClose();
        } catch (err) {
          notifyError(err, "添加失败");
        }
      }}
    />
  );
}
