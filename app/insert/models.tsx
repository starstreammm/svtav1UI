import type { VideoInfo, VideoTranscodeArgs } from "~/models/task";
import { type LanguageKey } from "~/models/const";


export interface VideoInsertConfig {
    priority: boolean;
    transcode_worker_id: string | null;
    whisper_worker_id: string | null;
    llm_worker_id: string | null;

    allow_av1: boolean;
    multi_in_one: boolean;
    only_subtitle: boolean;

    rotate: number | null;
    subtitle: LanguageKey | null | undefined;
    tran: LanguageKey | null;
    tran_inmediate: boolean;
}

export interface VideoResponse {
    info: VideoInfo;
    args: VideoTranscodeArgs;
}

export type LLMResponse = [string, LanguageKey];
