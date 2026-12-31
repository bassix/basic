# 38 · Assistant

This file states the requirements for the optional AI assistant port in the admin, which is off by default and limited to local models.

Out of scope: any automation (sending, approval) and further providers. Build-outs activate the assistant via `ASSISTANT_DSN` without changing the starter.

## Requirements

- **R-38-01** Context `Assistant` with port `AssistantInterface { draftReply(ReplyRequest): Draft; translate(TranslationRequest): Draft; isAvailable(): bool }`; `ReplyRequest` (kind contact|comment, text, subject, operator name, locale) and `TranslationRequest` (title, teaser, body, source and target locale) are immutable DTOs built by Contact and Blog in their application layer (Deptrac keeps entities inside their context). `Draft` holds text, model, duration and the note "Draft, check before sending".
- **R-38-02** Adapters `NullAssistant` (default, `isAvailable() = false`) and `OllamaAssistant` (`ASSISTANT_DSN=ollama://host:11434?model=<model>&timeout=60`), selected via `ASSISTANT_DSN` (empty = null). The Ollama adapter calls `/api/chat` with `stream: false` and a fixed system text from `templates/core/assistant/<task>.<locale>.txt`; an error or timeout returns 503 as problem JSON, never an empty draft.
- **R-38-03** `POST /api/admin/assistant/draft` with `{ kind: contact|comment|translation|seo, id, locale }` (action `assistant.draft`): before loading the source and before any transmission, the voter checks the read permission for exactly this `kind` and `id` (`contact.read`, `comments.read`, or `blog.write` for translations and SEO suggestions, #660, which also names the Symfony AI Bundle as the planned implementation); a foreign or manipulated `kind`/`id` answers 403 without data and without a model call. 404 if the adapter is unavailable; rate limit 30/h per user; every call is logged with user, kind, model and duration, never content.
- **R-38-04** The adapter sends only the DTO fields (text, subject, operator name); sender e-mail, name and IP hash are never transmitted, and the admin sees what is transmitted before sending. `docs/assistant.md` notes the privacy policy implication of an external host.
- **R-38-05** Contact request and comment details get a "Reply" area (text field, "Copy", "Open by e-mail" as `mailto:`; for comments "Save as reply comment" with status `approved`); "Draft reply" and, in the news form, "Suggest translation" appear only if `/api/site.features.assistant = true`. A draft lands editable in the text field; nothing is sent automatically.
- **R-38-06** Tests: unit for DSN parsing and errors (with `MockHttpClient`), functional for 404/503/200 with a fake adapter, Jest for button visibility; no test against a real Ollama in CI.

## Acceptance

- **AK-38-01** With `ASSISTANT_DSN` empty there is no button and the endpoint answers 404.
- **AK-38-02** Locally with Ollama running, a reply draft to a contact request appears in under 60 s with a log entry without content.
