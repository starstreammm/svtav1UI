import type { ImageInfo } from "~/models/task";
import type { LLMResponse, VideoResponse } from "./models";

type InputFile = VideoResponse | ImageInfo | LLMResponse;

export function isAvif(file: ImageInfo): boolean {
    return file.path.toLowerCase().endsWith(".avif");
}

function inputPath(file: InputFile): string {
    if (Array.isArray(file)) return file[0];
    return "info" in file ? file.info.path : file.path;
}

export function appendUniqueFiles<T extends InputFile>(current: T[], incoming: T[]): T[] {
    const paths = new Set(current.map(inputPath));
    const additions = incoming.filter(file => {
        const path = inputPath(file);
        if (paths.has(path)) return false;
        paths.add(path);
        return true;
    });
    return additions.length ? [...current, ...additions] : current;
}

export function findDuplicatePath(files: InputFile[]): string | undefined {
    const paths = new Set<string>();
    for (const file of files) {
        const path = inputPath(file);
        if (paths.has(path)) return path;
        paths.add(path);
    }
}
