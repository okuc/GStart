import { useState, useEffect, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./CalendarWidget.scss";
import Icon from "../common/Icon";
import { getDayInfo, dayBadge, isRestDay, type DayKind } from "../../lib/calendar";
import { normalizeTasks, tasksForDate, type CalendarTask } from "../../lib/taskCalendar";

interface Props {
  onClose: () => void;
}

const monthNames = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];
const dayNames = ["日", "一", "二", "三", "四", "五", "六"];
const kindText: Record<DayKind, string> = {
  workday: "工作日",
  weekend: "周末",
  holiday: "节假日",
  makeup: "调休上班",
};

export default function CalendarWidget({ onClose }: Props) {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [tasks, setTasks] = useState<CalendarTask[]>([]);

  useEffect(() => {
    invoke<unknown>("get_tasks")
      .then((raw) => setTasks(normalizeTasks(raw)))
      .catch(() => setTasks([]));
  }, []);

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const today = new Date();

  const prevMonth = () => { setCurrentDate(new Date(year, month - 1, 1)); setSelectedDate(null); };
  const nextMonth = () => { setCurrentDate(new Date(year, month + 1, 1)); setSelectedDate(null); };
  const goToday = () => { setCurrentDate(new Date()); setSelectedDate(new Date()); };

  const isToday = (date: Date) =>
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();

  const isSameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

  // 补全整周格子：月初空位 + 月末补齐，避免各月高度跳动。
  const days = useMemo(() => {
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Date[] = [];
    for (let i = 0; i < firstWeekday; i++) cells.push(new Date(year, month, 1 - firstWeekday + i));
    for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(year, month, d));
    const total = Math.ceil(cells.length / 7) * 7;
    for (let i = cells.length; i < total; i++) cells.push(new Date(year, month, daysInMonth + 1 + (i - cells.length)));
    return cells;
  }, [year, month]);

  const infoFor = (date: Date) => getDayInfo(date);
  const tasksOn = (date: Date) => tasksForDate(tasks, date);

  const detailDate = selectedDate || today;
  const detailInfo = getDayInfo(detailDate);
  const detailTasks = tasksForDate(tasks, detailDate);
  const detailFestival = detailInfo.lunarFestival || detailInfo.solarFestival || detailInfo.jieQi;

  return (
    <div className="calendar-overlay" onClick={onClose}>
      <div className="calendar-widget" onClick={(e) => e.stopPropagation()}>
        <div className="calendar-header">
          <button onClick={prevMonth}>&lt;</button>
          <span className="calendar-title" onClick={goToday} title="回到今天">
            {year}年 {monthNames[month]}
          </span>
          <button onClick={nextMonth}>&gt;</button>
          <button className="close-btn" aria-label="关闭" onClick={onClose}><Icon name="x" size={13} /></button>
        </div>

        <div className="calendar-grid">
          {dayNames.map((d) => (
            <div key={`h-${d}`} className="calendar-day-name">{d}</div>
          ))}
          {days.map((date, i) => {
            const inMonth = date.getMonth() === month;
            const info = infoFor(date);
            const dayTasks = tasksOn(date);
            const todayFlag = isToday(date);
            const selectedFlag = selectedDate ? isSameDay(date, selectedDate) : false;
            const rest = isRestDay(info);
            return (
              <div
                key={i}
                role="button"
                tabIndex={0}
                className={[
                  "calendar-day",
                  inMonth ? "" : "outside",
                  rest ? "rest" : "",
                  info.kind === "makeup" ? "makeup" : "",
                  info.kind === "holiday" ? "holiday" : "",
                  todayFlag ? "today" : "",
                  selectedFlag ? "selected" : "",
                ].filter(Boolean).join(" ")}
                title={`${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()} ${kindText[info.kind]}${info.holidayName ? " · " + info.holidayName : ""}`}
                onClick={() => setSelectedDate(date)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setSelectedDate(date); }}
                data-date={date.getDate()}
              >
                <span className="calendar-day-num">{date.getDate()}</span>
                <span className="calendar-day-badge">{dayBadge(info)}</span>
                {dayTasks.length > 0 && <span className="calendar-task-dot" title={`${dayTasks.length} 项计划任务`} />}
              </div>
            );
          })}
        </div>

        <div className="calendar-detail">
          <div className="detail-head">
            <span className="detail-date">
              {detailDate.getFullYear()}年{detailDate.getMonth() + 1}月{detailDate.getDate()}日
              <span className={`detail-kind kind-${detailInfo.kind}`}>{kindText[detailInfo.kind]}</span>
            </span>
            {detailFestival && <span className="detail-festival">{detailFestival}</span>}
          </div>
          <div className="detail-meta">
            <span>农历 {detailInfo.lunarMonth}月{detailInfo.lunarDay}</span>
            <span>{detailInfo.ganZhiYear}</span>
            {detailInfo.jieQi && <span>节气 {detailInfo.jieQi}</span>}
            {detailInfo.holidayName && <span>{detailInfo.holidayName}</span>}
          </div>
          <div className="detail-tasks">
            {detailTasks.length === 0 ? (
              <span className="detail-no-task">当日无计划任务</span>
            ) : (
              detailTasks.map((t) => (
                <span key={t.id} className="detail-task">
                  {t.time && <span className="detail-task-time">{t.time}</span>}
                  {t.name}
                </span>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
