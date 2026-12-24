# Living backlog — post-spec polish

Track follow-ups that are **not** numbered MASTER_SPEC phases. Update this file
when items land or when priorities change.

## Done in `feature/post-audit-improvements`

| Item | Notes |
|---|---|
| Repo hygiene | Removed editor-local files, audit report, and root progress tracker from Git |
| Cost controls | `gpt-6-luna`, max completion tokens, history trim, RAG caps, global daily cap |
| Caddy X-Forwarded-For overwrite | Real client IP for auth rate limits |
| Stream uploads + concurrency gate | Disk spool + `document_upload_max_concurrent` |
| Extract timeout | `document_extract_timeout_seconds` around parsers |
| `llm_usage (user_id, created_at)` index | Alembic `f60718293a4b` |
| Safe markdown (ADR 0008) | `frontend/js/utils/markdown.js` for chat + notes |
| Subject picker on generate | Notes / quizzes / flashcards |
| Broader Playwright flow | Upload → process → chat → quiz |
| Admin content isolation tests | Admin 404 on member subjects/docs/chat/notes |
| Soft quiz grading | Trim + casefold |
| Flashcard `known` status | Set on Known button, not only box 5 |
| Quota advisory lock | `pg_advisory_xact_lock` near monthly limit |
| Stronger password policy | Letter + digit + small denylist |
| Dedupe Progress nav | Dashboard only (progress lives on home) |
| `pip-audit` in CI | OSV scan on locked deps |
| Eval harness stub | `evals/README.md` |
| Study reminders and "Coming back" | Opt-in reminder emails, days of use, admin overview of who returns (API section 9a) |
| Weekly parent report | One confirmed parent per student, sent on Sunday evenings (API section 10) |
| VPS dry-run checklist | Documented in `docs/DEPLOYMENT.md` (live host still ops) |

## Deferred (needs infra / product approval)

| Item | Why deferred | Next step |
|---|---|---|
| Live VPS dry-run | Needs a paid host, DNS, SMTP, secrets | Follow `docs/DEPLOYMENT.md` §3 checklist on a real VPS |
| Caddy edge rate limit | Stock `caddy:alpine` has no rate_limit module | xcaddy + caddy-ratelimit, or upstream WAF |
| Shared rate limiter (Redis) | Multi-worker only; invents new infra | ADR + approval before adding Redis |
| Object storage (S3) | ADR 0007 local volume OK for demo | ADR when multi-host |
| Metrics / Sentry | Needs hosted app + DSN | After first VPS deploy |
| Full breach-password API | Online HIBP adds network dependency | Optional later; denylist covers demo |
| Live RAG evals | Spends provider credits | Expand `evals/` with `-m live` datasets |

## Intentionally out of scope

OCR, sharing, social login, payments, editing generated content,
full-text search in the global search bar.
