import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const QueueTime = createContext<number | null>(null);

export function WaitingClock({ children }: { children: ReactNode }) {
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, []);

    return <QueueTime value={now}>{children}</QueueTime>;
}

// History records have fixed timestamps; waiting forecasts are seconds from now.
export function useTaskDate(value: string | number | null) {
    const now = useContext(QueueTime);
    if (typeof value === "string") return new Date(value);
    return value && now ? new Date(now + value * 1000) : null;
}
