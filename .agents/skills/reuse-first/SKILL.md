---
name: reuse-first
description: Check this before writing any backend route, database function, realtime/SSE code, file upload or delete logic, user lookup, toast/error handling, or any "infrastructure" (module-level state, timers, raw SQL, a new registry or cache). Lists where Sayr already implements each of these so you reuse it instead of building a parallel version.
metadata:
  audience: developers
  workflow: feature-development
---

## Why this exists

During the knowledge base work (SAY-122) an agent wrote, in one sitting: a raw `db.query.user` lookup when `getUsersByIds()` already existed, a copy of the `DELETE /file` route's storage-path and ownership rules inside another route, a raw-SQL `LIKE` scan over JSON content, and a module-level presence registry with its own `setInterval` sweeper next to an SSE server that already tracks every connected client. Each piece "worked", but each was a second, unreviewed version of something the repo already does — and two of them were security-sensitive. The user caught it and asked for stricter rules. This skill is those rules.

The general rule in `AGENTS.md` ("Search before you build") still applies; this skill is the concrete map of what to search for and where it lives.

## The rules

1. **Find the existing thing first, and say which one you're using.** Before writing a helper, route, query or hook, grep for it and check the table below. In your message to the user, name the existing function/route you're reusing, or say explicitly that you searched and found nothing.
2. **No new infrastructure without asking.** Stop and ask the user before adding any of: module-level mutable state in the backend (`new Map()` / arrays holding runtime data), `setInterval`/`setTimeout` loops in the backend, a new background job or queue, raw SQL (`sql\`...\`` / `db.execute`) where the drizzle query builder can express it, a new SSE channel/room, a new storage path, or a new auth/permission mechanism. These are the things that are expensive to get wrong and easy to duplicate.
3. **Never copy security logic.** Ownership checks, storage-key building, permission checks and plan checks must be called, not re-implemented. If the logic you need is trapped inside a route handler, extract it into a shared function (and use it from both places) — and tell the user you're doing that — rather than pasting a copy.
4. **Prefer the existing flow over a "better" server-side one.** If the client already handles something (uploads, file deletion, toasts, optimistic updates) through a shared helper, use that flow even if a server-side version seems cleaner. Changing *where* something happens is an architecture decision for the user.
5. **When a task description asks for something new** (e.g. "show who else has the draft open") and nothing existing fits, propose the design in one or two lines — naming the existing pieces it builds on — and get a yes before writing it.

## Where things already live

### Backend (`apps/backend`)

| Need | Use | Location |
|---|---|---|
| Permission check | `traceOrgPermissionCheck(userId, orgId, "area.key")` | `apps/backend/util.ts` |
| Org membership check | `isOrganizationMember(orgId, userId)` | `@repo/database` |
| Plan / limits | `@repo/edition` (`checkKnowledgeBaseWrite`, `enforceLimit` in `apps/backend/util.ts`, `getLimitsForEdition`) | see the `edition` skill |
| Errors | `c.get("recordWideError")({ name, error, code, message, contextData })` | every route; pattern in `AGENTS.md` |
| Tracing | `createTraceAsync()` | `@repo/opentelemetry` (`packages/opentelemetry/src/trace.ts`) |
| Realtime to members | `sseBroadcastToRoom(orgId, room, { type, data }, excludeId)`; `findClientBysseId` to skip the sender | `apps/backend/routes/events/index.ts` |
| Realtime to the public page | `sseBroadcastPublic(orgId, message)` — only for content that is already public | same file |
| Which clients/users are connected | `findSSEClientsByUserId`, the client registry and room membership in the SSE server | same file — build "who's online/viewing" features on this, don't add a second registry |
| Presence ("who else has X open") | `setClientViewing(sseClientId, userId, orgId, channel, target, seq)` stores `viewing` on the tab's own SSE client and broadcasts `UPDATE_PRESENCE {target, userIds}` to that room; cleared automatically on disconnect or eviction. Client side: see `useKbDraftPresence` (`components/knowledge-base/use-kb-draft-presence.ts`) — POST on mount, null on unmount, re-POST when the SSE client id changes, a rising `seq` so out-of-order calls are dropped | same file |
| New event type | add it to `ServerEventBaseMessage["type"]` (`apps/backend/routes/events/types.ts`) and the client union (`apps/start/src/lib/serverEvents.ts`) | both, in the same change |
| Rate limiting | `checkFixedWindowRateLimit(key, limitPerMinute)` — Redis fixed one-minute window; used by MCP (`checkMcpRateLimit`) and KB reader votes. Return 429 with `Retry-After` | `apps/backend/lib/rateLimit.ts` |
| Anonymous reader identity | `getClientIP` + `getAnonHash` (no IP stored), as task votes and KB votes do | `apps/backend/util.ts` |
| File upload | `POST /file` (user or org-private via `privateId`) | `apps/backend/routes/api/internal/v1/file.ts` |
| File delete | `parseStoredFileUrl` (URL validation + storage key), `canDeleteStoredFile` (own file, or org admin for others' org-private files), `removeStoredFile`. Used by `DELETE /file` and by KB article delete / draft discard (`removeUnusedKbFiles`) | `apps/backend/lib/files.ts` |
| Media URLs in a ProseKit doc | `extractMediaUrls(doc)` (image/video `src`) | `@repo/util` |
| Rendering stored ProseKit content outside the editor | `sanitizeDocJSON(doc)` first (drops `javascript:` links / media), `isSafeLinkHref`, `normalizeDocJSON`; excerpts with `buildExcerpt(doc, length)` | `@repo/util` |
| Public (no key) API route | `apps/backend/routes/api/public/v1/` — serializers in `serialize.ts` (pick fields one by one: never spread a DB row), docs via `describeOkNotFound` / `describePaginatedRoute`. The knowledge base routes (`knowledgeBase.ts`) add per-IP `checkFixedWindowRateLimit` and a 60s `Cache-Control`. After adding a route, patch its paths into `apps/landing/src/data/openapi-public.json` (4-space JSON) and run `pnpm -F landing openapi:generate` | that folder |
| Telling public pages / SDK sites a KB change happened | `broadcastPublicArticle` / `broadcastPublicIndex` in `internal/v1/knowledgeBase.ts`, only when `listLiveKbArticleIds` shows a live article was or is affected; add the type to `packages/public/src/events/types.ts` too | `apps/backend/routes/api/internal/v1/knowledgeBase.ts` |
| KB files still in use | `listKbArticleMediaUrls`, `findUnusedKbMediaUrls` (every draft, published copy and version in the org) | `packages/database/src/functions/knowledgeBase.ts` |
| URL → ids / file name | `extractIdsFromUrl`, `getFileNameFromUrl`, `ensureCdnUrl` | `@repo/util` |

### Database (`packages/database`)

| Need | Use |
|---|---|
| Any read/write | an existing function in `packages/database/src/functions/*` first; otherwise add one there using the drizzle query API (`db.query.x.findFirst/findMany`, `db.insert/update/delete`) like its neighbours |
| Users by id | `getUserById`, `getUsersByIds` (returns `UserSummary`) |
| Org member ids | `getOrgMemberUserIds` |
| Knowledge base search | `searchKbArticles(text, { scope: "public" \| "member", ... })` — Postgres full-text over the generated `search_vector` columns, plus typo matching on titles (`word_similarity`) and tag names. Public scope = `kbArticlePublicWhere` + public tags; member scope includes drafts the user can see. Build new KB search UIs on it (admin: `GET /admin/knowledge-base/search`; public: `searchPublicKb`), never a `LIKE` scan |
| Public KB visibility | `kbArticlePublicWhere()` — the one definition of "readable on the public page" |
| Types | `$inferSelect`/`$inferInsert`, extended types in the schema index — derive, don't redeclare |
| Raw SQL | only with the user's OK and only when the query builder can't express it; `db.execute` returns an array (postgres-js) |

The `user` table is not on `schema` (it lives in the auth schema); use the functions above rather than querying it directly.

### Frontend (`apps/start`)

| Need | Use | Location |
|---|---|---|
| Rich text editing | `Editor` (ProseKit: uploads, mentions, slash menu) | `components/prosekit/editor.tsx` |
| Uploading pasted media in a doc | `processUploads(doc, visibility, orgId, toastId)` | `components/prosekit/upload.ts` |
| Uploading + deleting removed media | `processUploadsAndDeletions(...)` → `deleteFile()` → `DELETE /file` | same file, `lib/fetches/file.ts` |
| Resolving user ids to names/avatars | `resolveUsersByIds` | `lib/fetches/mention.ts` |
| Toasts around a request | `useToastAction().runWithToast(...)`, or `headlessToast` | `lib/util.ts`, `@repo/ui/components/headless-toast` |
| SSE subscription + handlers | `useServerEventsSubscription` + `useWSMessageHandler` | `hooks/` |
| SSE client id to exclude your own echo | `useStateManagement("sse-clientId")` | existing feature hooks |
| Boards, page layout, headers, palette, UI tokens | the `board`, `page-component`, `page-header`, `command-palette`, `ui-design-system` skills | `.agents/skills/` |

## Self-check before you hand work back

- Did I add any module-level state, timer, raw SQL, storage path, or permission logic? If yes, did the user OK it?
- Did I copy a block from another route/component instead of calling or extracting it?
- Can I name the existing function I reused for each concern (users, files, permissions, realtime, errors)?

If any answer is wrong, fix it before reporting the work as done, and tell the user what you changed.
