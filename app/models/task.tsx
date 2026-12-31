import type { TranscodeSettings } from "./settings";
import type { LanguageKey } from "./const";

// Image
export interface ImageInfo {
    path: string;
    output_name: string;
    size: number;
    width: number;
    height: number;
    sar: string;
    sar_fix: string;
    pix_fmt: string;
    output_pix_fmt: string;
    color_space: string;
    color_transfer: string;
    color_primaries: string;
    zscale: string;
    rotate: number | null;
}


export interface ImageTranscodeArgs {
    crf: number;
    cpu_used: number;
}

export interface ImageTaskInfo {
    type: "photo";
    transcode_worker_id?: string | null;
    input: ImageInfo[];
    output: string;
    args: ImageTranscodeArgs;
    settings: TranscodeSettings;
}



// Video
export interface VideoInfo {
    path: string;
    size: number;
    codec: string;
    width: number;
    height: number;
    sar: string;
    pix_fmt: string;
    color_space: string;
    color_transfer: string;
    color_primaries: string;
    bit_rate: number;
    frame_rate: number;
    duration: number;
    audio_bit_rate: number;
}


export interface VideoTranscodeArgs {
    pix_fmt: string;
    zscale: string;
    sar_fix: string;
    video_br: number;
    audio_br: number;
    rotate: number | null;
    trim_start: number;
    trim_end: number;
    subtitle: LanguageKey | null;
    tran: LanguageKey | null;
    tran_inmediate: boolean;
}

export interface VideoTaskInfo {
    transcode_worker_id?: string | null;
    whisper_worker_id?: string | null;
    llm_worker_id?: string | null;
    type: "video" | "whisper" | "whisper_llm" | "whisper_video" | "whisper_video_llm";
    input: VideoInfo[];
    output: string;
    args: VideoTranscodeArgs;
    settings: TranscodeSettings;
}


export function videoOutputs(task: VideoTaskInfo) {
    const stem = task.output.replace(/\.[^./]+$/, "");
    const paths = task.type.includes("video") ? [task.output] : [];
    if (task.args.subtitle) paths.push(`${stem}.${task.args.subtitle}.srt`);
    if (task.args.tran) paths.push(`${stem}.${task.args.tran}.srt`);
    return paths;
}

// LLM
export interface LLMTranslateArgs {
    original: LanguageKey;
    destination: LanguageKey;
}

export interface LLMTaskInfo {
    worker_id?: string | null;
    overwrite?: boolean;
    input: string; // Path
    output: string; // Path
    args: LLMTranslateArgs;
}

export type TaskInfo = VideoTaskInfo | ImageTaskInfo | (LLMTaskInfo & { type: "llm" });
