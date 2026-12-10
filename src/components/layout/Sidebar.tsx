import { useState } from "react";
import { useGroupStore } from "../../stores/groupStore";
import { useShortcutStore } from "../../stores/shortcutStore";
import "./Sidebar.scss";

const groupIcons: Record<string, string> = {
  application: "📱",
  folder: "📁",
  url: "🌐",
  contact: "👤",
};

export default function Sidebar() {
  const { groups, activeGroupId, setActiveGroup, toggleExpand, addGroup } =
    useGroupStore();
  const { shortcuts, setSearchQuery } = useShortcutStore();
  const [searchValue, setSearchValue] = useState("");

  const handleAddGroup = () => {
    const name = prompt("请输入分组名称：");
    if (name) {
      addGroup({
        name,
        groupType: "application",
        sortOrder: groups.length,
        isExpanded: true,
        isLocked: false,
      });
    }
  };

  const handleSearch = (value: string) => {
    setSearchValue(value);
    setSearchQuery(value);
  };

  const getGroupCount = (groupId: string) => {
    return shortcuts.filter((s) => s.groupId === groupId).length;
  };

  return (
    <div className="sidebar">
      <div className="sidebar-header">
        <span className="sidebar-title">分组</span>
        <button className="sidebar-add-btn" onClick={handleAddGroup} title="新建分组">
          +
        </button>
      </div>
      <div className="sidebar-list">
        {groups.map((group) => (
          <div
            key={group.id}
            className={`sidebar-item ${
              activeGroupId === group.id ? "active" : ""
            }`}
            onClick={() => setActiveGroup(group.id)}
            onDoubleClick={() => toggleExpand(group.id)}
            title={group.name}
          >
            <span className="sidebar-item-icon">
              {groupIcons[group.groupType] || "📦"}
            </span>
            <span className="sidebar-item-name">{group.name}</span>
            <span className="sidebar-item-count">
              {getGroupCount(group.id)}
            </span>
          </div>
        ))}
      </div>
      <div className="sidebar-footer">
        <div className="sidebar-search">
          <input
            type="text"
            placeholder="搜索快捷方式..."
            value={searchValue}
            onChange={(e) => handleSearch(e.target.value)}
          />
        </div>
      </div>
    </div>
  );
}
