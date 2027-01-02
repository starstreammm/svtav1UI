import { createContext, useContext } from "react";

export const ForecastTime = createContext(0);

const finishDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
export const taskTime = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
});

export function formatFinishDate(date: Date) {
    return finishDate.format(date);
}

export function formatFinish(date: Date) {
    return `${formatFinishDate(date)} ${taskTime.format(date)}`;
}

// Compare local calendar dates, not elapsed 24-hour periods across midnight or DST.
function calendarDay(date: Date) {
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

export function useTaskTime(value: string | number | null) {
    const fetchedAt = useContext(ForecastTime);
    if (typeof value === "string") return { date: new Date(value), days: 0 };
    if (!value || !fetchedAt) return { date: null, days: 0 };
    const date = new Date(fetchedAt + value * 1000);
    return { date, days: calendarDay(date) - calendarDay(new Date(fetchedAt)) };
}
