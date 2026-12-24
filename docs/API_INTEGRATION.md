# API Integration — AI Study Assistant

> **Status: ✅ Current through Phases 1–14 + auth hardening.** In development, FastAPI's
> OpenAPI UI (`/docs`) is the live contract reference. In production (`APP_ENV=production`),
> `/docs` and `/api/v1/openapi.json` are disabled.

## 1. Conventions

| Topic | Rule |
|---|---|
| Base path | `/api/v1` |
| Origin | Frontend and API are served from the same origin (no CORS) |
| Format | JSON (`application/json`); uploads use `multipart/form-data` |
| Authentication | HttpOnly session cookie set by `POST /auth/login` |
| CSRF | All `POST`, `PUT`, `PATCH`, `DELETE` requests from authenticated users send `X-CSRF-Token` |
| Identity | The user is always derived from the session. User IDs in request bodies are never trusted. |
| Pagination | `?limit=` (default 20, max 100) and `?offset=`; responses include `total` |
| Timestamps | ISO 8601 with time zone (UTC) |
| IDs | UUID strings |

### Error format

Every error response has the same shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable description safe to show to the user.",
    "details": {}
  }
}
```

| Status | Meaning |
|---|---|
| 400 / 422 | Malformed request / validation error |
| 401 | Not authenticated or session expired |
| 403 | Authenticated but not allowed (e.g. non-admin on admin route, missing CSRF token) |
| 404 | Not found — **also used for resources owned by another user** |
| 409 | Conflict (e.g. duplicate subject name, duplicate document) |
| 413 | File too large |
| 415 | Unsupported file type |
| 429 | Rate limited or usage quota exceeded |
| 500 | Unexpected error — generic message, no stack trace |

## 2. Streaming chat responses

`POST /api/v1/conversations/{id}/messages` responds with `text/event-stream`. Events:

| Event | Data |
|---|---|
| `token` | A fragment of the answer text |
| `sources` | Citation list (document sources and, if enabled, web sources) |
| `done` | Final message ID and usage summary |
| `error` | Error object in the standard format |

The frontend reads the stream with `fetch()` and `response.body.getReader()` (not `EventSource`,
which only supports `GET`).

## 3. Planned endpoints

All paths are relative to `/api/v1`. 🔒 = session required. 🛡️ = admin role required.

| Area | Method and path | Auth | Requirement |
|---|---|---|---|
| Health ✅ | `GET /health` → `200 {"status": "ok"}` | — | NFR-REL-1 |
| Health ✅ | `GET /health/ready` → `200` or `503 {"status", "checks": {"database"}}` | — | NFR-REL-1 |
| Auth ✅ | `POST /auth/register` | — | FR-AUTH-1 |
| Auth ✅ | `POST /auth/verify-email` | — | FR-AUTH-2 |
| Auth ✅ | `POST /auth/login` | — | FR-AUTH-3, FR-AUTH-5 (`429` when locked) |
| Auth ✅ | `POST /auth/logout` | 🔒 + CSRF | FR-AUTH-3 |
| Auth ✅ | `GET /auth/me` | 🔒 | FR-AUTH-3 |
| Auth ✅ | `POST /auth/password-reset/request` | — | FR-AUTH-4 (generic message always) |
| Auth ✅ | `POST /auth/password-reset/confirm` | — | FR-AUTH-4 |
| Account ✅ | `GET /account/usage` | 🔒 | FR-USAGE-1 |
| Account ✅ | `PATCH /account/password` | 🔒 + CSRF | FR-AUTH-6 (clears all sessions) |
| Account ✅ | `PATCH /account/profile` | 🔒 + CSRF | FR-I18N-1 |
| Account ✅ | `DELETE /account` | 🔒 + CSRF | FR-AUTH-6 |
| Admin ✅ | `GET /admin/users`, `GET /admin/usage` | 🔒🛡️ | FR-ADMIN-1 |
| Admin ✅ | `PATCH /admin/users/{id}`, `PATCH .../role`, `DELETE ...` | 🔒🛡️ | FR-ADMIN-1, FR-ADMIN-2 |
| Subjects | `GET`, `POST /subjects`; `GET`, `PATCH`, `DELETE /subjects/{id}` | 🔒 | FR-SUBJ-1 |
| Documents | `GET /documents?subject_id=`; `POST /documents` | 🔒 | FR-DOC-1, FR-DOC-2, FR-DOC-5 |
| Documents | `GET`, `DELETE /documents/{id}`; `POST /documents/{id}/retry` | 🔒 | FR-DOC-3, FR-DOC-5 |
| Chat ✅ | `GET`, `POST /conversations`; `GET`, `PATCH`, `DELETE /conversations/{id}` | 🔒 | FR-CHAT-1, FR-CHAT-6 |
| Chat ✅ | `GET`, `POST /conversations/{id}/messages` | 🔒 | FR-CHAT-2 … FR-CHAT-6 |
| Notes ✅ | `GET`, `POST /notes`; `GET`, `DELETE /notes/{id}` | 🔒 | FR-NOTE-1 |
| Quizzes ✅ | `GET`, `POST /quizzes`; `GET`, `DELETE /quizzes/{id}` | 🔒 | FR-QUIZ-1 |
| Quizzes ✅ | `POST /quizzes/{id}/attempts`; `POST .../attempts/{id}/submit` | 🔒 | FR-QUIZ-2 |
| Flashcards ✅ | `GET`, `POST /decks`; `GET`, `DELETE /decks/{id}`; `GET /decks/{id}/review`; `PATCH /flashcards/{id}` | 🔒 | FR-FLASH-1/2 |
| Progress ✅ | `GET /progress/summary`; `GET /progress/weak-topics` | 🔒 | FR-PROG-1, FR-PROG-2 |
| Search ✅ | `GET /search?q=` | 🔒 | FR-SEARCH-1 |
| Notifications | `GET /notifications`; `GET /notifications/unread-count`; `POST .../read`; `POST .../read-all`; `DELETE .../{id}` | 🔒 | FR-NOTIF-1 |
| Admin | `GET /admin/users`; `PATCH`, `DELETE /admin/users/{id}`; `GET /admin/usage` | 🔒🛡️ | FR-ADMIN-1 |

Detailed request/response schemas are added to this file in the phase that implements each area,
before the frontend work for that area starts.

### Auth cookies (ADR 0002)

| Cookie | HttpOnly | Purpose |
|---|---|---|
| `session` (prod: `__Host-session`) | yes | Opaque session token |
| `csrf` (prod: `__Host-csrf`) | no | Raw CSRF token; JS sends it as `X-CSRF-Token` on POST/PUT/PATCH/DELETE |

`Origin` must equal `APP_ORIGIN` on state-changing requests in production. Login requires a
verified email (`email_verified_at`). Unverified accounts receive the same generic
`Invalid email or password.` response as a bad password (no verification oracle). Register
creates an unverified account and emails a one-time link to
`{APP_ORIGIN}/verify-email.html?token=...` (Mailpit inbox in development:
http://127.0.0.1:8025).

**Abuse throttles (in addition to per-email login lockout):** `POST /auth/register`,
`POST /auth/password-reset/request`, and `POST /auth/login` are rate-limited per client IP
(and password-reset also per email). Exceeding the limit returns `429` with
`error.code = TOO_MANY_REQUESTS`, `details.retry_after_seconds`, and a `Retry-After` header.
In production set `TRUST_PROXY_HEADERS=true` so limits see the real client behind Caddy.

### Auth bodies (steps 3.2–3.3)

`POST /auth/register` → `201` `{ "user": { id, email, display_name, role, ui_language, email_verified_at }, "message": "..." }`
(or `503` if the verification email cannot be sent — the account is not kept; or `429` if IP limited)

`POST /auth/verify-email` `{ "token": "..." }` → `200` `{ "user": { ... } }` with `email_verified_at` set

`POST /auth/login` → `200` `{ "user": { ... } }` + Set-Cookie for session and csrf
(or `401` / `429` for lockout or IP throttle)

`GET /auth/me` → `200` `{ "user": { ... } }`

`POST /auth/logout` → `204` (requires CSRF) + clears cookies (Secure / `__Host-` flags matched)

## 4. Subjects and documents (Phase 4 contracts)

> **Status:** Implemented on `feature/documents-api` (pending merge after Phase 3). All routes
> require a valid session (`🔒`).

### Shared resource shapes

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "created_at": "2026-12-09T12:00:00+00:00",
  "updated_at": "2026-12-09T12:00:00+00:00"
}
```

**Subject**

```json
{
  "id": "uuid",
  "name": "Algorithms",
  "description": "Fall semester notes",
  "document_count": 3,
  "created_at": "…",
  "updated_at": "…"
}
```

`description` is optional (`null` when unset). Max length 500 characters.

**Document**

```json
{
  "id": "uuid",
  "subject_id": "uuid",
  "original_filename": "lecture-01.pdf",
  "file_type": "pdf",
  "size_bytes": 1048576,
  "status": "pending",
  "error_code": null,
  "error_message": null,
  "page_count": null,
  "created_at": "…",
  "updated_at": "…",
  "processed_at": null
}
```

Field names match the `documents` table in `DATABASE_DESIGN.md`. `file_type` is one of `pdf`,
`docx`, `pptx`. `status` is one of `pending`, `processing`, `ready`, `failed` (FR-DOC-3).
`error_code` / `error_message` are set when `failed`, otherwise `null`. `page_count` is the
number of pages or slides (`null` for DOCX and until processing finishes). The SHA-256 hash and
storage location are internal and never returned.

### Subjects

| Method | Path | Body | Success |
|---|---|---|---|
| `GET` | `/subjects?limit=&offset=` | — | `200` `{ "items": [Subject…], "total", "limit", "offset" }` |
| `POST` | `/subjects` | `{ "name": "string", "description"?: "string\|null" }` | `201` Subject |
| `GET` | `/subjects/{id}` | — | `200` Subject |
| `PATCH` | `/subjects/{id}` | `{ "name"?: "string", "description"?: "string\|null" }` | `200` Subject |
| `DELETE` | `/subjects/{id}` | — | `204` |

- Omitted PATCH fields stay unchanged; sending `"description": ""` or `null` clears it.
- Duplicate name for the same user → `409` `CONFLICT`.
- Unknown or another user's subject → `404` `NOT_FOUND`.

### Documents

| Method | Path | Body | Success |
|---|---|---|---|
| `GET` | `/documents?subject_id={uuid}&limit=&offset=` | — | `200` `{ "items": [Document…], "total": N }` |
| `POST` | `/documents` | `multipart/form-data`: `subject_id` (text), `file` | `201` Document |
| `GET` | `/documents/{id}` | — | `200` Document |
| `DELETE` | `/documents/{id}` | — | `204` |
| `POST` | `/documents/{id}/retry` | — | `202` Document |

Upload rules (FR-DOC-1, FR-DOC-2):

- Max file size default **20 MiB** → `413` `PAYLOAD_TOO_LARGE`. A DOCX/PPTX file whose unpacked
  contents exceed 200 MiB also returns `413`.
- Allowed types PDF, DOCX, PPTX, validated by content, not by file name → `415`
  `UNSUPPORTED_MEDIA_TYPE`.
- Identical content (same SHA-256) already uploaded by the same user → `409` `DUPLICATE_DOCUMENT`
  with `details.existing_document_id`.
- Per-user document limit (default **50**) reached → `409` `DOCUMENT_LIMIT_REACHED`. (`409`, not
  `429`: waiting does not help; the user has to delete documents first.)

Processing happens in the background worker (ADR 0004), so extraction problems never fail the
upload request. They set the document to `failed` with an `error_message`:

| Problem | Error code (backend) |
|---|---|
| No extractable text, e.g. a scanned document (FR-DOC-4) | `EMPTY_DOCUMENT` |
| Damaged or password-protected file | `UNREADABLE_DOCUMENT` |

List queries always filter by the authenticated owner; `subject_id` is optional (all subjects).

## 5. Conversations and chat (Phase 6 contracts)

> **Status:** Implemented. Session required. Web search toggle (FR-CHAT-4) uses Tavily (ADR 0011).

**Conversation**

```json
{
  "id": "uuid",
  "title": "New chat",
  "scope_type": "all",
  "scope_document_id": null,
  "scope_subject_id": null,
  "created_at": "…",
  "updated_at": "…"
}
```

`scope_type` is `all`, `document`, or `subject`. Document/subject scopes must reference the
caller's own resources (`404` otherwise).

| Method | Path | Body | Success |
|---|---|---|---|
| `GET` | `/conversations?limit&offset` | — | `200` `{ "items": [Conversation], "total" }` |
| `POST` | `/conversations` | `{ scope_type, scope_document_id?, scope_subject_id?, title? }` | `201` Conversation |
| `GET` | `/conversations/{id}` | — | `200` Conversation |
| `PATCH` | `/conversations/{id}` | `{ title }` | `200` Conversation |
| `DELETE` | `/conversations/{id}` | — | `204` |

**Message**

```json
{
  "id": "uuid",
  "role": "assistant",
  "content": "…",
  "web_search_used": false,
  "created_at": "…",
  "sources": [
    {
      "rank": 1,
      "source_type": "document",
      "source_label": "notes.pdf · p.2",
      "chunk_id": "uuid",
      "url": null
    }
  ],
  "diagram": null
}
```

`diagram` is `null` until the user asks for one (ADR 0013), then a Diagram:
`{ "title", "nodes": [{ "id", "kind": "concept"|"formula"|"graph"|"text", "label", "detail"?,
"latex"? (formula), "fn"? and "domain"? (graph) }], "edges": [{ "from", "to", "label" }] }`.

| Method | Path | Body | Success |
|---|---|---|---|
| `GET` | `/conversations/{id}/messages?limit&offset` | — | `200` `{ "items": [Message], "total" }` |
| `POST` | `/conversations/{id}/messages` | `{ content, web_search? }` (`web_search` default `false`) | `200` `text/event-stream` |
| `POST` | `/conversations/{id}/messages/{message_id}/diagram` | — | `200` `{ "message_id", "diagram": Diagram }`; `404` for user messages; `422` `reason: generation_failed` when the model's diagram is unusable |

SSE events from `POST .../messages`:

| Event | Data |
|---|---|
| `token` | `{ "text": "…" }` fragment |
| `sources` | `{ "items": [ source… ] }` |
| `done` | `{ "message_id", "usage": { "input_tokens", "output_tokens" } }` |
| `error` | `{ "code", "message", "details" }` |

## 6. Progress (Phase 9 contracts)

> **Status:** Implemented. Session required. Built from `study_events`, quiz attempts and flashcards
> (FR-PROG-1, FR-PROG-2). Opening notes/quizzes/decks/subjects/ready documents records activity.

| Method | Path | Success |
|---|---|---|
| `GET` | `/progress/summary` | `200` summary object below |
| `GET` | `/progress/weak-topics?limit` | `200` `{ "items": [ { "topic", "wrong_count" } ] }` |

```json
{
  "streak_days": 3,
  "quiz_scores": [
    {
      "attempt_id": "uuid",
      "completed_at": "…",
      "score": 2,
      "max_score": 5,
      "quiz_title": "Quiz — Biology",
      "subject_id": "uuid",
      "subject_name": "Biology"
    }
  ],
  "flashcards": { "total": 12, "known": 4, "learning": 8 },
  "activity_last_7_days": [{ "date": "2026-12-10", "count": 5 }],
  "continue_studying": {
    "resource_type": "deck",
    "resource_id": "uuid",
    "title": "Deck — Biology",
    "href": "/flashcards.html?id=uuid",
    "suggested_action": "progress.action.deck",
    "subject_id": "uuid"
  }
}
```

`continue_studying` may be `null` when the user has no study resources yet.
`suggested_action` is an i18n key (`progress.action.*`) translated by the frontend.
Quiz and deck links use `?id=` so the target page can open that resource directly.

### National exam topics

Every task of a national exam test belongs to one topic from a fixed list per subject
(`app/domain/exam_topics.py`; the web app has the names under `national.topic.*`). The topic is
returned with the results only, never while the test is open, because it could be a hint.

| Method | Path | Added |
|---|---|---|
| `GET` | `/national-exams/progress` | `weak_topics`: `[{ subject, topic, lost, points, tasks }]`, most points lost first, from the 5 latest graded tests of each subject; `subjects[].last_exam_id` |
| `GET` | `/national-exams/attempts/{id}` | `results[].topic`; `focus_topic` (set when a practice test is about one topic) |
| `POST` | `/national-exams/{exam_id}/attempts` | optional `topic` with `kind: "generated"`: practice on that topic only. Unknown topic, or `listening` → `422` |

Tests read before topics existed get them the next time someone starts them (one extra AI call per
test, once).

## 7. Search (Phase 10 contracts)

> **Status:** Implemented. Session required. Matches names/titles only (FR-SEARCH-1) — not
> document body text (that stays in chat).

| Method | Path | Success |
|---|---|---|
| `GET` | `/search?q=` | `200` `{ "query", "groups": [ { "resource_type", "items": [ hit… ] } ] }` |

`resource_type` is one of `subject`, `document`, `note`, `quiz`, `deck`. Empty query → `422`.
Results are owner-scoped and case-insensitive; Georgian titles match by substring.
Only names/titles (and document filenames) are searched — not subject descriptions or bodies.

## 8. Notifications (Phase 11 contracts)

> **Status:** Implemented. Session required. Created when a document becomes ready/failed and when
> notes/quizzes/decks are generated successfully (FR-NOTIF-1). Study-tool generation failures also
> emit `*_failed` notifications in a separate committed transaction (the API error still returns).
> Rows older than `NOTIFICATION_RETENTION_DAYS` (default 90) are purged by the worker.

| Method | Path | Success |
|---|---|---|
| `GET` | `/notifications?limit&offset` | `200` `{ items, total, unread_count }` |
| `GET` | `/notifications/unread-count` | `200` `{ unread_count }` |
| `POST` | `/notifications/{id}/read` | `200` notification |
| `POST` | `/notifications/read-all` | `200` `{ updated }` |
| `DELETE` | `/notifications/{id}` | `204` |

`event_type` values: `document_ready`, `document_failed`, `note_ready`, `note_failed`,
`quiz_ready`, `quiz_failed`, `deck_ready`, `deck_failed`. Frontend translates via `notif.event.*`.

## 9. Usage quotas (Phase 12 contracts)

> **Status:** Implemented. Monthly per-user token budgets from `llm_usage` (FR-USAGE-1,
> NFR-COST-1). Defaults: `CHAT_MONTHLY_TOKEN_QUOTA=500000`, `EMBEDDING_MONTHLY_TOKEN_QUOTA=2000000`.
> Chat operations (`chat`, `notes`, `quiz`, `flashcards`) share the chat budget; `embed` uses the
> embedding budget. When exhausted, AI actions return `429` with code `USAGE_QUOTA_EXCEEDED`
> (chat checks run before SSE so streaming still returns HTTP 429). Document indexing fails the
> job with the same code; non-AI features keep working.

| Method | Path | Success |
|---|---|---|
| `GET` | `/account/usage` | `200` `{ chat, embedding }` each `{ kind, used, limit, remaining, period_start }` |

### Operator notes

| Topic | Behaviour |
|---|---|
| Reset period | Calendar month in **UTC** (`period_start` = first day of the UTC month). Not a per-user billing anniversary. |
| Concurrency | Check-then-use without reservation; two parallel requests near the limit can both pass. Acceptable at current scale. |
| Chat coupling | Grounded chat needs query embedding, so chat requires **both** chat and embedding headroom. Exhausted embed quota also blocks chat/notes/quiz/deck generation even if chat tokens remain. |

## 9a. Study reminders and coming back

> **Status:** Implemented. Reminder emails are opt-in. The worker sends them between 17:00 and
> 20:00 in Georgia to verified, active, not banned students with no visit on the last 3 full
> calendar days (last visit on Monday: the earliest email is on Friday). At most one every 72
> hours; after 3 without a visit they stop until the student comes back. All days are calendar
> days in Georgia (UTC+4).

| Method | Path | Auth | Success |
|---|---|---|---|
| `GET` | `/reminders` | 🔒 | `200` `{ enabled }`: `true`, `false`, or `null` when the student was not asked yet |
| `PUT` | `/reminders` | 🔒 | Body `{ enabled: true \| false }`. `200` `{ enabled }` |
| `POST` | `/reminders/stop` | none | Body `{ token }` from the email link. `204`, also when already off; `404` for an unknown token. There is no `GET`: mail scanners open links |
| `GET` | `/admin/retention?from=&to=&limit=&offset=` | 🔒🛡️ | `200`, see below. `from`/`to` are sign-up dates (`YYYY-MM-DD`, both included, at most 366 days, default the last 60 days); `limit` 1-100 (20) and `offset` page the students |

`GET /admin/retention` returns `{ from, to, today, signed_up, took_test, active_today,
active_last_7_days, came_back, weeks, students }`. Administrators are left out of every number.

| Field | Meaning |
|---|---|
| `signed_up` | Accounts created in the period, including ones that never confirmed their email |
| `took_test` | Of those, students with at least one graded national exam test |
| `active_today`, `active_last_7_days` | Of those, students with a visit today, or today or in the 6 days before |
| `came_back[]` | `{ day, first_day, last_day, returned, eligible }`. Day 1 = a visit on the day after sign-up; day 7 = on any of days 7-13; day 14 = on any of days 14-20. `eligible` counts only students for whom all those days are over |
| `weeks[]` | `{ start, end, active, signed_up }`, Monday to Sunday, newest first, at most 12, none before the first sign-up. `signed_up` = students of the period who had signed up by the end of that week |
| `students` | `{ items, total, limit, offset }`; items are `{ id, display_name, username, signed_up, active_days, tests_finished, last_active, quiet_days, status }`. `status`: `slipping` (last visit 3-13 days ago), `away` (14 or more), `active`; in that order, most recently seen first |

A **visit** is any signed-in request except those open pages repeat by themselves (unread counts,
message threads, an open competition room, documents being processed). The list is
`BACKGROUND_REQUESTS` in `backend/app/application/activity.py`: **add new polling endpoints there**,
or a forgotten open tab will count as a student who came back.

## 10. Weekly parent report

> **Status:** Implemented. A student invites one parent by email. The parent gets nothing but that
> invitation until they confirm, and can stop the emails without an account. The worker sends the
> report on Sundays from 18:00 in Georgia; a week that is more than 24 hours late is skipped, and
> a failed delivery is tried again after an hour. The text is made from saved results, without AI.

| Method | Path | Auth | Success |
|---|---|---|---|
| `GET` | `/parent-report` | 🔒 | `200` `{ status, email, language, invited_at, last_report_at }` |
| `PUT` | `/parent-report` `{ email, language }` | 🔒 + CSRF | `200` same object. A new address gets an invitation; the same address only saves the language |
| `POST` | `/parent-report/resend` | 🔒 + CSRF | `200` same object |
| `DELETE` | `/parent-report` | 🔒 + CSRF | `204` |
| `GET` | `/parent-report/preview?language` | 🔒 | `200` `{ language, heading, period, sections: [ { title, paragraphs, items } ] }` |
| `GET` | `/public/parent-report?token` | — | `200` `{ student_name, status, language }`; changes nothing |
| `POST` | `/public/parent-report/confirm` `{ token }` | — | `200` same object |
| `POST` | `/public/parent-report/stop` `{ token }` | — | `200` same object |

`status` is `none` (students only), `pending`, `active` or `stopped`; `language` is `en` or `ka`.
Emails link to `{APP_ORIGIN}/parent-report.html?token=…&action=confirm|stop`, which asks for a
button press. An unknown token returns `404`.

`details.reason` on errors: `parent_email_invalid`, `parent_own_email`,
`parent_email_unavailable` (this address said no before, from any account; the reason is not
revealed), `parent_invite_limit` (`429`; 4 invitations a day per student, 3 per address),
`parent_invite_failed` (`503`), `parent_confirmed` and `parent_stopped` (`409`). After a stop the
student can remove the parent or invite another one; the address stays blocked for every account
(`blocked_report_emails` keeps only its hash, also after the student's account is deleted).

## 11. Contract change process


1. Propose the change in the pull request description (and update this file).
2. The other developer reviews it — especially if their frontend or backend code depends on it.
3. Breaking changes are avoided; if unavoidable, both sides are updated in the same pull request.
