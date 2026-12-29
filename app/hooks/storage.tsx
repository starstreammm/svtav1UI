import { useEffect, useState } from "react";

// Path preferences now live on the manager. Never import another manager's paths.
if (typeof window !== "undefined") {
    try {
        for (const key of ["inputPath", "outputPath", "multi-outputPath"]) {
            localStorage.removeItem(key);
        }
    } catch (error) {
        console.warn("Could not remove old path preferences", error);
    }
}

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
