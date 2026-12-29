import type { Execution } from "./waiting";
import type { ImageInfo, ImageTranscodeArgs, LLMTranslateArgs, VideoInfo, VideoTranscodeArgs } from "./task";
import type { LanguageKey } from "./const";

export interface VideoCompleted {
    type: "video";
    input: VideoInfo[];
    output: VideoInfo;
    subtitles: Partial<Record<"whisper" | "llm", string>>;
    args: VideoTranscodeArgs;
    total_consumed: string;
    finished_time: string;
}

export interface ImageCompleted {
    type: "photo";
    input: ImageInfo[];
    output: ImageInfo[];
    args: ImageTranscodeArgs;
    total_consumed: string;
    finished_time: string;
}

interface WhisperCompleted {
    type: "whisper";
    input: string[];
    output: string;
    args: LanguageKey;
    total_consumed: string;
    finished_time: string;
}

interface LLMCompleted {
    type: "llm";
    input: string;
    output: string;
    args: LLMTranslateArgs;
    total_consumed: string;
    finished_time: string;
}

export type ApiCompleted = Execution & (VideoCompleted | ImageCompleted | WhisperCompleted | LLMCompleted);
