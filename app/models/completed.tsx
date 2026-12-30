import type { Execution } from "./waiting";
import type { ImageInfo, ImageTranscodeArgs, LLMTranslateArgs, VideoInfo, VideoTranscodeArgs } from "./task";
import type { LanguageKey } from "./const";

interface VideoCompleted {
    type: "video";
    input: VideoInfo[];
    output: VideoInfo;
    subtitles: Partial<Record<"whisper" | "llm", string>>;
    args: VideoTranscodeArgs;
}

interface ImageCompleted {
    type: "photo";
    input: ImageInfo[];
    output: ImageInfo[];
    args: ImageTranscodeArgs;
}

interface WhisperCompleted {
    type: "whisper";
    input: string[];
    output: string;
    args: LanguageKey;
}

interface LLMCompleted {
    type: "llm";
    input: string;
    output: string;
    args: LLMTranslateArgs;
}

export type ApiCompleted = Execution & {
    total_consumed: string;
    finished_time: string;
} & (VideoCompleted | ImageCompleted | WhisperCompleted | LLMCompleted);
