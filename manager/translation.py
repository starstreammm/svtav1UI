"""Manager-only OpenAI-compatible translation. Never send API credentials to a device."""

import re
from pathlib import Path

import httpx


def connection(settings):
    parts = [part.strip() for part in (settings.llm_key or "").split(";")]
    if len(parts) == 3 and all(parts):
        return parts
    return None


async def translate(task, source, settings, provider, output: Path, progress):
    url, key, model = provider
    cues = [block.split("\n", 2) for block in re.split(r"\n[ \t]*\n+", source.strip())]
    if any(len(cue) != 3 or "-->" not in cue[1] for cue in cues):
        raise ValueError("Expected an SRT file with numbered, timed cues")
    args = task["args"]
    instruction = (
        f"Translate from {args['original']} to {args['destination']}. "
        "Use one translated line per input line, in order. No numbering.\n"
    )
    async with httpx.AsyncClient(timeout=120) as client:
        start = 0
        while start < len(cues):
            lines = []
            length = 0
            for index in range(start, len(cues)):
                line = " ".join(cues[index][2].splitlines())
                if lines and length + len(line) > settings.max_input:
                    break
                lines.append(line)
                length += len(line) + 1
            response = await client.post(
                url.rstrip("/") + "/chat/completions",
                headers={"Authorization": f"Bearer {key}"},
                json={
                    "model": model,
                    "temperature": settings.temperature,
                    "max_tokens": settings.max_tokens,
                    "messages": [msg.model_dump() for msg in settings.prompt]
                    + [{"role": "user", "content": instruction + "\n".join(lines)}],
                },
            )
            response.raise_for_status()
            answer = response.json()["choices"][0]["message"]["content"].strip()
            # The v4 prompt requests this exact header before the first cue.
            header, _, body = answer.partition("\n")
            if header.strip() == "Singal: yyytttqqq.":
                answer = body.lstrip()
            translated = answer.splitlines()
            if len(translated) != len(lines) or not all(s.strip() for s in translated):
                raise ValueError("Model returned the wrong number of subtitle lines")
            for line in translated:
                cues[start][2] = line
                start += 1
            progress(start * 100 / len(cues), f"{start} / {len(cues)} cues")
    output.write_text("\n\n".join("\n".join(cue) for cue in cues) + "\n", encoding="utf-8")
