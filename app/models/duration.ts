export function duration(value: number) {
    const seconds = Math.ceil(value);
    const h = Math.floor(seconds / 3600);
    const m = Math.floor(seconds / 60) % 60;
    return h ? `${h}h ${m}m` : m ? `${m}m ${seconds % 60}s` : `${seconds}s`;
}

export function eta(value: number) {
    return value > 0 ? duration(value) : "—";
}

export function sumConsumed(values: string[]) {
    if (values.length === 1) return values[0];

    // The manager stores whole-second Python timedeltas: "[N days, ]H:MM:SS".
    let total = 0;
    for (const value of values) {
        const [clock, days] = value.split(", ").reverse();
        const [h, m, s] = clock.split(":").map(Number);
        total += (days ? parseInt(days, 10) * 86400 : 0) + h * 3600 + m * 60 + s;
    }
    const days = Math.floor(total / 86400);
    const prefix = days ? `${days} day${days === 1 ? "" : "s"}, ` : "";
    const minutes = String(Math.floor(total / 60) % 60).padStart(2, "0");
    const seconds = String(total % 60).padStart(2, "0");
    return `${prefix}${Math.floor(total / 3600) % 24}:${minutes}:${seconds}`;
}
