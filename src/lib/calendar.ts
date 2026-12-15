/** 日历辅助：农历 / 节气 / 法定节假日 / 工作日判断。
 *
 * 农历与节假日数据来自 lunar-javascript（内置国务院放假调休表，逐年更新）。
 * 未收录的年份回退为「周六周日=休息日」的简单规则，不会误报节假日。
 */
import { Solar, HolidayUtil } from "lunar-javascript";

export type DayKind = "workday" | "weekend" | "holiday" | "makeup";

export interface DayInfo {
  /** 农历日期：初一、十五、廿三等 */
  lunarDay: string;
  /** 农历月份：正、二、腊等（前面已带「月」由调用方拼接） */
  lunarMonth: string;
  /** 农历节的显示文案（春节/端午等），无则空串 */
  lunarFestival: string;
  /** 公节日（元旦/劳动节等），无则空串 */
  solarFestival: string;
  /** 节气名（立春/清明等），无则空串 */
  jieQi: string;
  /** 干支年 + 生肖，如「丙午 马」 */
  ganZhiYear: string;
  /** 日期类型 */
  kind: DayKind;
  /** 节假日名称（含调休时所属的节），无则空串 */
  holidayName: string;
}

const toSolar = (date: Date) => Solar.fromYmd(date.getFullYear(), date.getMonth() + 1, date.getDate());

/** 取某一天的完整日历信息。传入的 Date 只取年月日，忽略时间。 */
export function getDayInfo(date: Date): DayInfo {
  const solar = toSolar(date);
  const lunar = solar.getLunar();

  const festivals = lunar.getFestivals(); // 农历节端午/中秋等 + 部分公历节
  const solarFestivals = solar.getFestivals(); // 公历节元旦/劳动节/国庆等
  const jieQi = lunar.getJieQi() || "";

  const holiday = HolidayUtil.getHoliday(solar.getYear(), solar.getMonth(), solar.getDay());
  const weekday = date.getDay();
  const isWeekend = weekday === 0 || weekday === 6;

  let kind: DayKind;
  let holidayName = "";
  if (holiday) {
    holidayName = holiday.getName();
    kind = holiday.isWork() ? "makeup" : "holiday";
  } else {
    kind = isWeekend ? "weekend" : "workday";
  }

  return {
    lunarDay: lunar.getDayInChinese(),
    lunarMonth: lunar.getMonthInChinese(),
    lunarFestival: festivals.find((f: string) => !solarFestivals.includes(f)) || "",
    solarFestival: solarFestivals[0] || "",
    jieQi,
    ganZhiYear: `${lunar.getYearInGanZhi()} ${lunar.getYearShengXiao()}`,
    kind,
    holidayName,
  };
}

/** 该日的主显示标签：节气 > 农历节 > 公历节 > 农历日。
 *  格子空间有限，只显示最「重要」的一个。 */
export function dayBadge(info: DayInfo): string {
  if (info.jieQi) return info.jieQi;
  if (info.lunarFestival) return info.lunarFestival;
  if (info.solarFestival) return info.solarFestival;
  if (info.lunarDay === "初一") return `${info.lunarMonth}月`;
  return info.lunarDay;
}

/** 是否休息日（用于着色）：节假日与周末算休息，调休上班不算。 */
export function isRestDay(info: DayInfo): boolean {
  return info.kind === "holiday" || info.kind === "weekend";
}
