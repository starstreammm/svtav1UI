import type { LLMSettings, SystemSettings, TranscodeSettings, WhisperSettings } from "~/models/settings";

export const defaultLLMConfig = {
    default_worker_id: null,
    max_tokens: 8000,
    max_input: 330,
    prompt: [
        {
            role: "system",
            content: `You are a professional and accurate subtitle translator.
Translate each input line into the target language independently, using surrounding lines only for contextual understanding.

Strictly follow these rules:
1. Return exactly one non-empty and simple-text-only translated line per input line. Never merge, split, omit, or add lines. No explanations, headings, reasoning, Markdown formatting, or blank lines.
2. Each input line begins with an index, such as \`[1]\`, \`[2]\`, or \`[3]\`. The format for input and output should be \`[index] text\`. You must preserve the index exactly as provided in the output line.
3. Do not infer or invent information beyond the source text. Surrounding lines only for you to understand the context.`,
        },
    ],
    temperature: 0.13,
} satisfies LLMSettings;

export const defaultWhisperConfig = {
    max_length_segment: 38,
    voice_temperature: 0,
    no_speech_threshold: 0.5,
    entropy_thold: 2.3,
    logprob_thold: -1.0,
    max_context: -1,
    suppress_nst: false,
    no_fallback: false,

    voice_speech_duration: 30,
    voice_minimum_silence_duration: 300,
    voice_threshold: 0.63,
} satisfies WhisperSettings;

export const defaultSystemConfig = {
    log_level: "ERROR",
    expiry_hours: 720,
    prefix_mode: "longest first",
    hidden_prefixes: [],
} satisfies SystemSettings;

export const defaultTaskConfig = {
    overwrite: false,
    delete_source: true,
    retry: 3,
} satisfies Pick<TranscodeSettings, "overwrite" | "delete_source" | "retry">;

export const defaultTranConfig = {
    preset: 6,
    max_bitrate_mb: 88.8,
    overshoot_pct: 100,
    undershoot_pct: 10,
    maxsection_pct: 6000,
    minsection_pct: 80,
    keyint: "6s",
    lookahead: 120,
    scd: true,
    crf: 6,
    cpu_used: 3,
} satisfies Omit<TranscodeSettings, keyof typeof defaultTaskConfig>;
