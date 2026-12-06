# Zenith integration

`src/integrations/zenith/ZenithClient` calls Zenith (FastAPI, `Sesame/zenit/backend`) with built-in `fetch`.

## Config (`AppConfig.zenith`)
`ZENITH_BASE_URL` (default `http://localhost:8000`), `ZENITH_API_KEY` (sent as `X-Zenit-Key`; required only when Zenith has `ZENIT_API_KEY` set), `ZENITH_TIMEOUT_MS` (default 30000, enforced with `AbortSignal.timeout`).

## Endpoint chosen
`POST /transform-text/` `{text, prompt}` -> `{transformed_text, message}`. It is the only generic one-shot
text endpoint: the instruction goes in `prompt`, so draft / summarize / rewrite all fit.
Other endpoints are domain-specific (`/interpret-command/` is clinic-only, `/generate-content/` and
`/ai-blog/*` are CMS/SEO writers) and not suitable for chat.

Errors surface as `ZenithError` (`kind`: `timeout | http | network | invalid_response`). Each call logs one
structured line `{event, userId, endpoint, durationMs, ok}`; text, prompts and keys are never logged.

## New WhatsApp-specific endpoint: recommended
`/transform-text/` is a stopgap:
- The system prompt is fixed to "CMS" framing and the output is always one `transformed_text` string, so
  intent interpretation ("what does this message want?") needs hand-parsed JSON inside that string.
- Fixed `max_tokens=2048`, temperature 0.65 and provider groq; no conversation history, language or
  tone parameters, and no token usage returned for metering.
- On model failure it returns HTTP 200 with `{error, transformed_text: <original>}`; the client maps `error` to a failure, but a proper status is cleaner.
Suggested: `POST /whatsapp/assist/` with `{mode: interpret|draft|summarize, messages[], locale}` returning a
typed result (`intent`, `data`, `reply`) plus token usage. Zenith was not modified by this task.

## Limits
Zenith has no per-user rate limit, one shared API key, and a model fallback chain (Groq, Gemini); 502 means an
unusable model answer and is worth one retry (the client does not retry). Not verified against a live Zenith.
