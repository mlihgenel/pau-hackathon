// Saf zaman yardımcıları: istemci ve sunucuda ortak. SimTime = demo günü 00:00'dan itibaren dakika.
import type { SimTime, TaskType } from "./types";

export const DEMO_DATE = "2026-12-02"; // Çarşamba
export const DEMO_WEEKDAY = 3; // 1=Pzt … 7=Paz
export const DAY = 1440;
export const DAY_START = "08:00";
export const DAY_END = "18:00";
export const MIN_GAP = 15;
export const START_TIME = "08:45";
export const TASK_MIN: Record<TaskType, number> = { light: 10, normal: 20, deep: 35 };

const WEEKDAY_TR = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];
const WEEKDAY_TR_LONG = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"];
const MONTH_TR = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];

export const dayIndex = (t: SimTime): number => Math.floor(t / DAY);
export const minuteOfDay = (t: SimTime): number => ((t % DAY) + DAY) % DAY;
export const weekdayOf = (t: SimTime): number => ((((DEMO_WEEKDAY - 1 + dayIndex(t)) % 7) + 7) % 7) + 1;

export function hhmmToMin(s: string): number {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + (m || 0);
}
export const at = (day: number, hhmm: string): SimTime => day * DAY + hhmmToMin(hhmm);

export function fmtHHMM(t: SimTime): string {
  const m = minuteOfDay(t);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function parseISO(iso: string): number {
  const [y, mo, d] = iso.split("-").map(Number);
  return Date.UTC(y, mo - 1, d);
}
export const dateToDay = (iso: string): number => Math.round((parseISO(iso) - parseISO(DEMO_DATE)) / 86400000);
export function dayToDate(day: number): string {
  const d = new Date(parseISO(DEMO_DATE) + day * 86400000);
  return d.toISOString().slice(0, 10);
}

export const weekdayName = (t: SimTime, long = false): string =>
  (long ? WEEKDAY_TR_LONG : WEEKDAY_TR)[weekdayOf(t) - 1];

/** "Çar 13:30" */
export const fmtTR = (t: SimTime): string => `${weekdayName(t)} ${fmtHHMM(t)}`;

/** "Çar 2 Ara" */
export function fmtDateTR(t: SimTime): string {
  const d = new Date(parseISO(DEMO_DATE) + dayIndex(t) * 86400000);
  return `${weekdayName(t)} ${d.getUTCDate()} ${MONTH_TR[d.getUTCMonth()]}`;
}

export const startOfDay = (t: SimTime): SimTime => dayIndex(t) * DAY;
export const endOfDay = (t: SimTime): SimTime => at(dayIndex(t), DAY_END);
