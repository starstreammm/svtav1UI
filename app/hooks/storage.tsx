import { useEffect, useState } from "react";

export default function useLocalStorage<T>(key: string, defaultValue: T) {
    const [state, setState] = useState<T>(() => {
        if (typeof window === "undefined") return defaultValue;
        try {
            const stored = localStorage.getItem(key);
            return stored === null ? defaultValue : (JSON.parse(stored) as T);
        } catch (error) {
            console.warn("Could not read preference", key, error);
            return defaultValue;
        }
    });

    useEffect(() => {
        try {
            localStorage.setItem(key, JSON.stringify(state));
        } catch (error) {
            console.warn("Could not save preference", key, error);
        }
    }, [key, state]);

    return [state, setState] as const;
}
