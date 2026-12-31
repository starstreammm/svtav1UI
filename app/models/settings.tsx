export interface PrefixRule {
    mode: "normal" | "regular";
    find: string;
}

export const managerLogLevels = ["ERROR", "WARNING", "INFO", "DEBUG"] as const;

export interface SystemSettings {
    log_level: (typeof managerLogLevels)[number];
    prefix_mode: "longest first" | "manual";
    hidden_prefixes: PrefixRule[];
    expiry_hours: number;
}

export interface TranscodeSettings {
    // General Settings
    overwrite: boolean;
    delete_source: boolean;
    retry: number;

    // Transcoder Settings
    preset: number;
    max_bitrate_mb: number;
    overshoot_pct: number;
    undershoot_pct: number;
    minsection_pct: number;
    maxsection_pct: number;
    keyint: string;
    lookahead: number;
    scd: boolean;

    // Image Transcoder Settings
    crf: number;
    cpu_used: number;
}

export interface WhisperSettings {
    // whisper settings
    voice_temperature: number
    max_length_segment: number
    no_speech_threshold: number
    entropy_thold: number
    logprob_thold: number
    max_context: number
    suppress_nst: boolean
    no_fallback: boolean

    // VAD settings
    voice_speech_duration: number
    voice_minimum_silence_duration: number
    voice_threshold: number
}

export interface LLMSettings {
    default_worker_id: string | null;
    max_tokens: number;
    max_input: number;
    prompt: { role: "system" | "user" | "assistant"; content: string }[];
    temperature: number;
}

export interface TranslatorSettings extends WhisperSettings, LLMSettings {
    llm_type: "openai-api" | "local";
    llm_key: string | null;
}

export interface ApiPath {
    dir: string[]
    file: string[]
}
