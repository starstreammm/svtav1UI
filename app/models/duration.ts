export function duration(value: number) {
    const seconds = Math.ceil(value);
    const h = Math.floor(seconds / 3600);
    const m = Math.floor(seconds / 60) % 60;
    return h ? `${h}h ${m}m` : m ? `${m}m ${seconds % 60}s` : `${seconds}s`;
}

export function eta(value: number) {
    return value > 0 ? duration(value) : "—";
}
