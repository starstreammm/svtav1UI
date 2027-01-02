import ky from "ky";

const prefix = "/web";
export const api = ky.create({
    prefix,
    timeout: 38000,
    retry: 0,
    headers: {
        "Content-Type": "application/json",
    },
});

export function apiEvents(path: string) {
    return new EventSource(`${prefix}/${path}`);
}
