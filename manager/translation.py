"""Manager-only OpenAI-compatible translation. Never send API credentials to a device."""

import json
import re
from pathlib import Path

import httpx

from .logs import log


class TranslationError(ValueError):
    """A translation diagnostic safe to display without provider credentials."""


def failure_reason(error: Exception) -> str:
    if isinstance(error, httpx.HTTPStatusError):
        return f"Provider returned HTTP {error.response.status_code}"
    if isinstance(error, (TranslationError, OSError)):
        return str(error)
    return type(error).__name__


def connection(settings):
    parts = [part.strip() for part in (settings.llm_key or "").split(";")]
    if len(parts) == 3 and all(parts):
        return parts
    return None


async def read_completion(response, messages, dialogue):
    response.raise_for_status()
    if "text/event-stream" not in response.headers.get("content-type", "").lower():
        await response.aread()
        answer = response.json()["choices"][0]["message"]["content"]
        dialogue.update(messages=messages, chunks=[answer], buffered=True)
        return answer

    chunks = []
    dialogue.update(messages=messages, chunks=chunks, buffered=False)
    async for line in response.aiter_lines():
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if data == "[DONE]":
            break
        event = json.loads(data)
        if event.get("error"):
            raise TranslationError("Translation provider reported a streaming error")
        choices = event["choices"]
        if not choices:  # Usage-only events carry no text.
            continue
        choice = choices[0]
        content = (choice.get("delta") or {}).get("content")
        if content:
            chunks.append(content)
        if choice.get("finish_reason") == "error":
            raise TranslationError("Translation provider stopped generation with an error")
        if choice.get("finish_reason"):
            break
    else:
        raise TranslationError("Translation stream ended before completion")
    return "".join(chunks)


async def translate(uid, task, source, settings, retry, provider, output: Path, progress, dialogue):
    url, key, model = provider
    cues = [block.split("\n", 2) for block in re.split(r"\n[ \t]*\n+", source.strip())]
    if any(len(cue) != 3 or "-->" not in cue[1] for cue in cues):
        raise TranslationError("Expected an SRT file with numbered, timed cues")
    args = task["args"]
    instruction = f"Translate from {args['original']} to {args['destination']}:\n"
    prompt = [msg.model_dump() for msg in settings.prompt]
    translated = []
    # Providers accept the flag directly, as a template argument, or both.
    options = dict(
        stream=True, enable_thinking=False, chat_template_kwargs={"enable_thinking": False}
    )
    async with httpx.AsyncClient(timeout=120) as client:

        async def request(lines):
            messages = prompt + [{"role": "user", "content": instruction + "\n".join(lines)}]
            # Keep the last matching prompt/reply visible between non-streaming responses.
            if not dialogue.get("buffered"):
                dialogue.update(messages=messages, chunks=[])
            body = dict(
                model=model,
                temperature=settings.temperature,
                max_tokens=settings.max_tokens,
                messages=messages,
            )
            while True:
                log.debug("Job %s: requesting translation of %d cues", uid, len(lines))
                async with client.stream(
                    "POST",
                    url.rstrip("/") + "/chat/completions",
                    headers={"Authorization": f"Bearer {key}"},
                    json={**body, **options},
                ) as response:
                    log.debug("Job %s: provider returned HTTP %d", uid, response.status_code)
                    if response.status_code in (400, 422):
                        error = await response.aread()
                        # Keep at least one explicit opt-out on every retry.
                        if "chat_template_kwargs" in options and "enable_thinking" in options:
                            rejected = re.search(
                                rb"\b(chat_template_kwargs|enable_thinking)\b", error
                            )
                            if rejected:
                                del options[rejected[1].decode()]
                                continue
                        if "stream" in options and re.search(rb"\bstream(?:ing)?\b", error, re.I):
                            del options["stream"]
                            continue
                    answer = await read_completion(response, messages, dialogue)
                    break
            results = {}
            for line in answer.splitlines():
                fields = line.strip().split(maxsplit=1)
                if len(fields) == 2:
                    results.setdefault(fields[0], fields[1])
            return results

        start = 0
        while start < len(cues):
            lines = []
            length = 0
            for index in range(start, len(cues)):
                body = " ".join(cues[index][2].splitlines())
                line = f"[{index + 1}] {body}"
                if lines and length + len(line) > settings.max_input:
                    break
                lines.append(line)
                length += len(line) + 1
            results = await request(lines)
            for line in lines:
                tag = f"[{start + 1}]"
                text = results.get(tag)
                for attempt in range(retry):
                    if text:
                        break
                    log.debug("Job %s: retrying cue %s (%d/%d)", uid, tag, attempt + 1, retry)
                    text = (await request([line])).get(tag)
                if text:
                    index, timing, _ = cues[start]
                    translated.append(f"{index}\n{timing}\n{text}")
                start += 1
            progress(start * 100 / len(cues), f"{start} / {len(cues)} cues")
    if not translated:
        raise TranslationError("No subtitle cues were translated")
    if len(translated) < len(cues):
        log.warning(
            "Job %s: provider omitted %d cues after retries", uid, len(cues) - len(translated)
        )
    output.write_text("\n\n".join(translated) + "\n", encoding="utf-8")
