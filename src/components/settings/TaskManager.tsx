import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./TaskManager.scss";
import { notifyError } from "../../lib/toast";

interface ScheduledTask {
  id: string;
  name: string;
  taskType: "launch" | "url" | "reminder" | "system";
  target?: string;
  triggerType: "datetime" | "periodic" | "startup" | "daily" | "weekly" | "monthly" | "network" | "date";
  triggerConfig: string;
  enabled: boolean;
  lastRun?: number;
  createdAt: number;
}

interface Props {
  onClose: () => void;
}

export default function TaskManager({ onClose }: Props) {
  const [tasks, setTasks] = useState<ScheduledTask[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [newTask, setNewTask] = useState({
    name: "",
    taskType: "launch" as "launch" | "url" | "reminder" | "system",
    target: "",
    triggerType: "datetime" as ScheduledTask["triggerType"],
    triggerConfig: "",
  });
  // 选择器状态
  const [dateValue, setDateValue] = useState("");
  const [timeValue, setTimeValue] = useState("");
  const [periodValue, setPeriodValue] = useState("60");
  const [periodUnit, setPeriodUnit] = useState<"seconds" | "minutes" | "hours">("seconds");
  const [weekdayValue, setWeekdayValue] = useState("0"); // 0=周一
  const [monthdayValue, setMonthdayValue] = useState("1");
  // 网络触发：留空=探测默认站点；日期触发：YYYY-MM-DD 或 MM-DD
  const [networkProbe, setNetworkProbe] = useState("");
  const [dateOnly, setDateOnly] = useState("");
  const [dateYearly, setDateYearly] = useState(false);

  useEffect(() => {
    loadTasks();
  }, []);

  const loadTasks = async () => {
    try {
      const result = await invoke<ScheduledTask[]>("get_tasks");
      setTasks(result);
    } catch {}
  };

  const buildTriggerConfig = (): string => {
    switch (newTask.triggerType) {
      case "datetime": {
        if (!dateValue) return "";
        const time = timeValue || "00:00";
        return `${dateValue} ${time}:00`;
      }
      case "periodic": {
        const val = parseInt(periodValue) || 60;
        let secs = val;
        if (periodUnit === "minutes") secs = val * 60;
        if (periodUnit === "hours") secs = val * 3600;
        return String(secs);
      }
      case "startup":
        return "startup";
      case "daily":
        return timeValue || "08:00";
      case "weekly":
        return `${weekdayValue},${timeValue || "08:00"}`;
      case "monthly":
        return `${monthdayValue},${timeValue || "08:00"}`;
      case "network":
        return networkProbe.trim();
      case "date": {
        if (!dateOnly) return "";
        // 每年重复时只存 MM-DD，避免跨年后失效
        return dateYearly ? dateOnly.slice(5) : dateOnly;
      }
      default:
        return "";
    }
  };

  const resetForm = () => {
    setNewTask({ name: "", taskType: "launch", target: "", triggerType: "datetime", triggerConfig: "" });
    setDateValue("");
    setTimeValue("");
    setPeriodValue("60");
    setPeriodUnit("seconds");
    setWeekdayValue("0");
    setMonthdayValue("1");
    setNetworkProbe("");
    setDateOnly("");
    setDateYearly(false);
    setEditingTaskId(null);
    setShowAdd(false);
  };

  const handleEdit = (task: ScheduledTask) => {
    setEditingTaskId(task.id);
    setNewTask({
      name: task.name,
      taskType: task.taskType,
      target: task.target || "",
      triggerType: task.triggerType,
      triggerConfig: task.triggerConfig,
    });
    if (task.triggerType === "datetime") {
      const [date, time] = task.triggerConfig.split(" ");
      setDateValue(date || "");
      setTimeValue(time ? time.slice(0, 5) : "");
    } else if (task.triggerType === "weekly" || task.triggerType === "monthly") {
      const [day, time] = task.triggerConfig.split(",");
      if (task.triggerType === "weekly") setWeekdayValue(day || "0");
      else setMonthdayValue(day || "1");
      setTimeValue(time || "08:00");
    } else if (task.triggerType === "periodic") {
      const secs = parseInt(task.triggerConfig) || 60;
      if (secs % 3600 === 0) { setPeriodValue(String(secs / 3600)); setPeriodUnit("hours"); }
      else if (secs % 60 === 0) { setPeriodValue(String(secs / 60)); setPeriodUnit("minutes"); }
      else { setPeriodValue(String(secs)); setPeriodUnit("seconds"); }
    } else if (task.triggerType === "network") {
      setNetworkProbe(task.triggerConfig || "");
    } else if (task.triggerType === "date") {
      const cfg = task.triggerConfig || "";
      if (/^\d{2}-\d{2}$/.test(cfg)) {
        // 每年重复：补上今年年份便于日期控件显示
        setDateYearly(true);
        setDateOnly(`${new Date().getFullYear()}-${cfg}`);
      } else {
        setDateYearly(false);
        setDateOnly(cfg);
      }
    }
    setShowAdd(true);
  };

  const handleSubmit = async () => {
    const config = buildTriggerConfig();
    if (!newTask.name || !config) return;
    try {
      const existing = tasks.find((t) => t.id === editingTaskId);
      const task: ScheduledTask = {
        ...newTask,
        id: editingTaskId || `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        triggerConfig: config,
        enabled: existing?.enabled ?? true,
        lastRun: existing?.lastRun,
        createdAt: existing?.createdAt ?? Date.now(),
      };
      if (editingTaskId) {
        await invoke("update_task", { id: editingTaskId, task });
        setTasks(tasks.map((t) => (t.id === editingTaskId ? task : t)));
      } else {
        await invoke("create_task", { task });
        setTasks([...tasks, task]);
      }
      resetForm();
    } catch (err) {
      // 关键：失败时不要 resetForm，否则用户以为保存成功、填的内容也一并丢了
      notifyError(err, "计划任务保存失败");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await invoke("delete_task", { id });
      setTasks(tasks.filter((t) => t.id !== id));
    } catch (err) {
      notifyError(err, "删除计划任务失败");
    }
  };

  const handleToggle = async (task: ScheduledTask) => {
    try {
      const updated = { ...task, enabled: !task.enabled };
      await invoke("update_task", { id: task.id, task: updated });
      setTasks(tasks.map((t) => (t.id === task.id ? updated : t)));
    } catch (err) {
      notifyError(err, "切换任务状态失败");
    }
  };

  const typeLabels: Record<string, string> = {
    launch: "启动程序",
    url: "打开网址",
    reminder: "提醒",
    system: "系统操作",
  };

  const triggerLabels: Record<string, string> = {
    datetime: "定时",
    periodic: "周期",
    startup: "启动时",
    daily: "每天",
    weekly: "每周",
    monthly: "每月",
    network: "联网时",
    date: "指定日期",
  };

  const formatTriggerDisplay = (task: ScheduledTask): string => {
    switch (task.triggerType) {
      case "datetime":
        return task.triggerConfig;
      case "periodic": {
        const secs = parseInt(task.triggerConfig) || 0;
        if (secs >= 3600 && secs % 3600 === 0) return `每 ${secs / 3600} 小时`;
        if (secs >= 60 && secs % 60 === 0) return `每 ${secs / 60} 分钟`;
        return `每 ${secs} 秒`;
      }
      case "startup":
        return "每次启动时";
      case "daily":
        return `每天 ${task.triggerConfig}`;
      case "weekly":
        return `周${["一", "二", "三", "四", "五", "六", "日"][parseInt(task.triggerConfig) || 0]} ${task.triggerConfig.split(",")[1]}`;
      case "monthly": {
        const [day, time] = task.triggerConfig.split(",");
        return `每月 ${day} 日 ${time}`;
      }
      case "network":
        return task.triggerConfig ? `联网时（探测 ${task.triggerConfig}）` : "联网时";
      case "date": {
        const cfg = task.triggerConfig;
        if (/^\d{2}-\d{2}$/.test(cfg)) return `每年 ${cfg}`;
        return cfg;
      }
      default:
        return task.triggerConfig;
    }
  };

  // 获取今天的日期字符串，用于 datetime-local 的 min 属性
  const todayStr = new Date().toISOString().slice(0, 10);

  return (
    <div className="task-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="task-manager">
        <div className="task-header">
          <h3>计划任务</h3>
          <button className="close-btn" onClick={onClose}>✕</button>
        </div>

        <div className="task-list">
          {tasks.length === 0 ? (
            <div className="task-empty">暂无计划任务</div>
          ) : (
            tasks.map((task) => (
              <div key={task.id} className="task-item">
                <input
                  type="checkbox"
                  checked={task.enabled}
                  onChange={() => handleToggle(task)}
                />
                <div className="task-info">
                  <div className="task-name">{task.name}</div>
                  <div className="task-meta">
                    {typeLabels[task.taskType]} · {triggerLabels[task.triggerType]} · {formatTriggerDisplay(task)}
                  </div>
                </div>
                <button className="task-edit" title="编辑" onClick={() => handleEdit(task)}>✏️</button>
                <button className="task-delete" onClick={() => handleDelete(task.id)}>🗑️</button>
              </div>
            ))
          )}
        </div>

        {showAdd ? (
          <div className="task-add-form">
            <div className="task-form-title">{editingTaskId ? "编辑任务" : "新建任务"}</div>
            <input
              type="text"
              placeholder="任务名称"
              value={newTask.name}
              onChange={(e) => setNewTask({ ...newTask, name: e.target.value })}
            />
            <select
              value={newTask.taskType}
              onChange={(e) => setNewTask({ ...newTask, taskType: e.target.value as any })}
            >
              <option value="launch">启动程序</option>
              <option value="url">打开网址</option>
              <option value="reminder">提醒</option>
              <option value="system">系统操作</option>
            </select>
            <input
              type="text"
              placeholder="目标路径/网址/提醒内容"
              value={newTask.target}
              onChange={(e) => setNewTask({ ...newTask, target: e.target.value })}
            />
            <select
              value={newTask.triggerType}
              onChange={(e) => {
                setNewTask({ ...newTask, triggerType: e.target.value as any, triggerConfig: "" });
                setDateValue("");
                setTimeValue("");
              }}
            >
              <option value="datetime">指定日期时间</option>
              <option value="daily">每天</option>
              <option value="weekly">每周</option>
              <option value="monthly">每月</option>
              <option value="periodic">间隔周期</option>
              <option value="startup">启动时</option>
              <option value="network">联网时</option>
              <option value="date">指定日期</option>
            </select>

            {/* 触发时间选择器 */}
            {newTask.triggerType === "datetime" && (
              <div className="datetime-picker">
                <input
                  type="date"
                  value={dateValue}
                  min={todayStr}
                  onChange={(e) => setDateValue(e.target.value)}
                />
                <input
                  type="time"
                  value={timeValue}
                  onChange={(e) => setTimeValue(e.target.value)}
                />
              </div>
            )}
            {(newTask.triggerType === "daily" || newTask.triggerType === "weekly" || newTask.triggerType === "monthly") && (
              <div className="datetime-picker">
                {newTask.triggerType === "weekly" && (
                  <select value={weekdayValue} onChange={(e) => setWeekdayValue(e.target.value)}>
                    {["一", "二", "三", "四", "五", "六", "日"].map((d, i) => (
                      <option key={d} value={i}>周{d}</option>
                    ))}
                  </select>
                )}
                {newTask.triggerType === "monthly" && (
                  <input type="number" min="1" max="31" value={monthdayValue} onChange={(e) => setMonthdayValue(e.target.value)} placeholder="日" />
                )}
                <input type="time" value={timeValue} onChange={(e) => setTimeValue(e.target.value)} />
              </div>
            )}
            {newTask.triggerType === "periodic" && (
              <div className="period-picker">
                <input
                  type="number"
                  min="1"
                  value={periodValue}
                  onChange={(e) => setPeriodValue(e.target.value)}
                  placeholder="间隔"
                />
                <select value={periodUnit} onChange={(e) => setPeriodUnit(e.target.value as any)}>
                  <option value="seconds">秒</option>
                  <option value="minutes">分钟</option>
                  <option value="hours">小时</option>
                </select>
              </div>
            )}

            {newTask.triggerType === "network" && (
              <div className="datetime-picker">
                <input
                  type="text"
                  value={networkProbe}
                  onChange={(e) => setNetworkProbe(e.target.value)}
                  placeholder="探测地址（留空用默认站点）"
                  style={{ flex: 1 }}
                />
              </div>
            )}

            {newTask.triggerType === "date" && (
              <div className="datetime-picker">
                <input
                  type="date"
                  value={dateOnly}
                  onChange={(e) => setDateOnly(e.target.value)}
                />
                <label className="yearly-toggle">
                  <input
                    type="checkbox"
                    checked={dateYearly}
                    onChange={(e) => setDateYearly(e.target.checked)}
                  />
                  每年重复
                </label>
              </div>
            )}

            <div className="form-actions">
              <button onClick={handleSubmit}>{editingTaskId ? "保存" : "添加"}</button>
              <button onClick={resetForm}>取消</button>
            </div>
          </div>
        ) : (
          <div className="task-footer">
            <button className="add-btn" onClick={() => setShowAdd(true)}>+ 添加任务</button>
          </div>
        )}
      </div>
    </div>
  );
}
