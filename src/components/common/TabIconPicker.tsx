import Icon, { CATEGORY_ICONS, iconName } from "./Icon";
import "./TabIconPicker.scss";

interface Props {
  /** 当前图标（可能是旧的 emoji 或 `i:xxx`） */
  current?: string | null;
  onPick: (value: string) => void;
  onClose: () => void;
}

/**
 * 标签页图标选择器。
 *
 * 以前是让用户手输 emoji，结果界面上混进各种彩色卡通图标；现在改成从内置
 * 线性图标里点选，存 `i:<name>`，和界面上其它图标保持同一套视觉语言。
 */
export default function TabIconPicker({ current, onPick, onClose }: Props) {
  const active = iconName(current);

  return (
    <div
      className="icon-grid-overlay"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="icon-grid-dialog">
        <div className="icon-grid-header">
          <span>选择图标</span>
          <button className="icon-grid-close" onClick={onClose} title="关闭">
            <Icon name="x" size={14} />
          </button>
        </div>
        <div className="icon-grid-body">
          {CATEGORY_ICONS.map((name) => (
            <button
              key={name}
              className={`icon-grid-item ${name === active ? "active" : ""}`}
              onClick={() => {
                onPick(`i:${name}`);
                onClose();
              }}
              title={name}
            >
              <Icon name={name} size={19} />
            </button>
          ))}
        </div>
        <div className="icon-grid-footer">图标跟随皮肤文字颜色，深色皮肤下自动变浅</div>
      </div>
    </div>
  );
}
