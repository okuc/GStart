declare module "lunar-javascript" {
  interface SolarInstance {
    getYear(): number;
    getMonth(): number;
    getDay(): number;
    getFestivals(): string[];
    getLunar(): LunarInstance;
  }
  interface LunarInstance {
    getDayInChinese(): string;
    getMonthInChinese(): string;
    getYearInGanZhi(): string;
    getYearShengXiao(): string;
    getJieQi(): string;
    getFestivals(): string[];
  }
  interface HolidayInstance {
    getName(): string;
    isWork(): boolean;
    getTarget(): string;
  }
  export const Solar: {
    fromYmd(y: number, m: number, d: number): SolarInstance;
    fromDate(date: Date): SolarInstance;
  };
  export const HolidayUtil: {
    getHoliday(y: number, m: number, d: number): HolidayInstance | null;
  };
}
