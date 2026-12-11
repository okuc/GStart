import { useState } from "react";
import "./CalendarWidget.scss";
import Icon from "../common/Icon";

interface Props {
  onClose: () => void;
}

export default function CalendarWidget({ onClose }: Props) {
  const [currentDate, setCurrentDate] = useState(new Date());

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const today = new Date();

  const monthNames = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];
  const dayNames = ["日", "一", "二", "三", "四", "五", "六"];

  const prevMonth = () => setCurrentDate(new Date(year, month - 1, 1));
  const nextMonth = () => setCurrentDate(new Date(year, month + 1, 1));
  const goToday = () => setCurrentDate(new Date());

  const isToday = (day: number) =>
    today.getFullYear() === year && today.getMonth() === month && today.getDate() === day;

  const days: (number | null)[] = [];
  for (let i = 0; i < firstDay; i++) days.push(null);
  for (let i = 1; i <= daysInMonth; i++) days.push(i);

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
            <div key={d} className="calendar-day-name">{d}</div>
          ))}
          {days.map((day, i) => (
            <div
              key={i}
              className={`calendar-day ${day ? "" : "empty"} ${day && isToday(day) ? "today" : ""}`}
            >
              {day}
            </div>
          ))}
        </div>
        <div className="calendar-footer">
          {today.toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric", weekday: "long" })}
        </div>
      </div>
    </div>
  );
}
