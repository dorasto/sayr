# @sayrio/public

Public JavaScript & TypeScript SDK for **Sayr.io**.  
Reads public Sayr organizations, tasks, releases and comments, streams real‑time
updates via **SSE (Server‑Sent Events)**, and creates tasks with an API key.

- ✅ REST + ServerEvents  
- ✅ Browser‑safe  
- ✅ TypeScript‑first  
- ✅ Zero runtime dependencies  
- ✅ Versioned API (`v1`)  
- ✅ Consistent `ApiResult<T>` responses  
- ✅ Real‑time public updates via **SSE**

> React hooks are available via the **`@sayrio/public/react`** sub‑path export.

---

## Installation

```bash
npm install @sayrio/public
```

or:

```bash
pnpm add @sayrio/public
```

---

## Core Concepts

### ✅ `ApiResult<T>`

All SDK methods return a **non‑throwing** result object:

```ts
interface ApiResult<T> {
  success: boolean;
  data: T | null;
  error: string | null;
}
```

Always check `success` before accessing `data`.

---

## Usage

### Basic Usage (REST)

Fetch a public organization.

`Sayr.org` is an alias for the latest API version (`v1`).

```ts
import Sayr from "@sayrio/public";

const res = await Sayr.org.get("acme");

if (!res.success) {
  console.error(res.error);
  return;
}

console.log(res.data.name);
```

Explicit versioned API:

```ts
const res = await Sayr.v1.org.get("acme");
```

---

## Organizations

### Fetch an Organization

```ts
const res = await Sayr.org.get("acme");

if (res.success) {
  console.log(res.data);
}
```

---

## Tasks

### List Tasks (Paginated)

```ts
const res = await Sayr.org.tasks.list("acme", {
  order: "desc",
  limit: 10,
});

if (!res.success) return;

res.data.items.forEach((task) => {
  console.log(task.title);
});

console.log(res.data.pagination);
```

Returned shape:

```ts
ApiResult<{
  items: Task[];
  pagination: Pagination;
}>
```

---

### Fetch a Single Task

```ts
const res = await Sayr.org.tasks.get("acme", 42);

if (res.success) {
  console.log(res.data.title);
}
```

Every task has a `url` to its page on the organization's public portal
(e.g. `https://acme.sayr.io/42`).

---

## Comments

### List Task Comments (Paginated)

```ts
const res = await Sayr.org.comments.list("acme", 42);

if (!res.success) return;

res.data.items.forEach((comment) => {
  console.log(comment.contentMarkdown);
});
```

Returned shape:

```ts
ApiResult<{
  items: Comment[];
  pagination: Pagination;
}>
```

---

## Labels & Categories

### Labels

```ts
const res = await Sayr.org.labels.list("acme");

if (res.success) {
  console.log(res.data);
}
```

### Categories

```ts
const res = await Sayr.org.categories.list("acme", "desc");

if (res.success) {
  console.log(res.data);
}
```

---

## Releases

An organization's public releases: release notes, status, dates, color and icon,
a link to the release page on Sayr, its public labels, and its public tasks. Private
tasks and private labels are never included.

### List Releases (Paginated)

```ts
// A changelog: every non-archived release, newest first
const res = await Sayr.org.release.list("acme", {
  status: ["planned", "in-progress", "released"],
  order: "desc",
  limit: 50,
});

if (!res.success) return;

for (const release of res.data.items) {
  console.log(release.name, release.status, release.releasedAt ?? release.targetDate);
  console.log(release.descriptionHtml); // release notes (also `descriptionMarkdown`)
  console.log(release.labels.map((label) => label.name));
  console.log(release.url); // https://acme.sayr.io/releases/<slug>
}
```

| Option   | Type                                          | Default | Description                                                                                                                                  |
| -------- | --------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `status` | `ReleaseStatus \| ReleaseStatus[] \| "all"`   | `"all"` | Filter by one or more statuses                                                                                                               |
| `order`  | `"asc" \| "desc"`                             | —       | Sort by release date (`releasedAt`, else `targetDate`, else `createdAt`). Omitted: upcoming by target date; for `"released"`, newest first |
| `limit`  | `number`                                      | `10`    | Releases per page (max 50)                                                                                                                   |
| `page`   | `number`                                      | `1`     | Page number                                                                                                                                  |

Returned shape:

```ts
ApiResult<{
  items: Release[];
  pagination: Pagination;
}>
```

---

### Fetch a Single Release

```ts
const res = await Sayr.org.release.get("acme", "v1-0");

if (!res.success) return;

const release = res.data;
console.log(release.descriptionMarkdown);

for (const task of release.tasks) {
  console.log(
    task.shortId,
    task.title,
    task.status,
    task.category?.name,
    task.labels.map((label) => label.name),
    task.url
  );
}
```

Returned shape: `ApiResult<ReleaseDetail>`, a `Release` plus:

```ts
interface ReleaseDetail extends Release {
  githubPullRequests: ReleasePullRequest[]; // `body` is always null
  tasks: ReleaseTask[]; // public tasks only, by short ID
}

interface ReleaseTask extends Task {
  assignees: UserSummary[];
}
```

---

### Release Types

```ts
type ReleaseStatus = "planned" | "in-progress" | "released" | "archived";

interface Release {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  description: unknown | null; // raw editor JSON
  descriptionHtml: string; // "" without a description
  descriptionMarkdown: string; // "" without a description
  status: ReleaseStatus;
  targetDate: string | null;
  releasedAt: string | null; // set once released
  color: string | null; // e.g. "hsla(210, 80%, 50%, 1)"
  icon: string | null;
  labels: Label[]; // public labels only
  leadId: string | null; // user ID
  createdBy: string | null; // user ID
  createdAt: string;
  updatedAt: string;
  url: string; // https://{org}.sayr.io/releases/{slug}
}
```

---

## Knowledge Base

An organization's public help center: published, public articles in public
collections, and public tags. Drafts, reader feedback, private articles and
private tags are never included. Only available when the organization has turned
its public knowledge base on; otherwise every call fails with
`"Knowledge base not available"`. Responses may be cached for up to a minute, and
a cache may serve a stale copy for up to 5 more minutes while it refreshes (pass
`{ cache: "no-cache" }` to skip it). Calls are rate limited per IP address (120
requests a minute).

### Collections and Tags

```ts
const collections = await Sayr.org.kb.collections("acme");
// [{ id, name, slug, description, articleCount, url }], in the organization's order

const tags = await Sayr.org.kb.tags("acme");
// [{ id, name, color, articleCount }], public tags in use, by name
```

### List Articles (Paginated)

```ts
const res = await Sayr.org.kb.articles("acme", { collection: "getting-started", limit: 50 });

if (!res.success) return;

for (const article of res.data.items) {
  console.log(article.title, article.excerpt, article.collection.name);
  console.log(article.tags.map((tag) => tag.name));
  console.log(article.url); // https://acme.sayr.io/kb/<collection>/<article>
}
```

| Option       | Type     | Default | Description                              |
| ------------ | -------- | ------- | ---------------------------------------- |
| `collection` | `string` | —       | Only articles in this collection (slug)  |
| `tag`        | `string` | —       | Only articles with this tag (ID)         |
| `limit`      | `number` | `20`    | Articles per page (max 50)               |
| `page`       | `number` | `1`     | Page number                              |

### Fetch an Article

```ts
const res = await Sayr.org.kb.article("acme", "reset-password");

if (!res.success) return;

const article = res.data;
// An old slug (from before the article was renamed) returns the article too.
if (article.slug !== "reset-password") {
  // update your link / redirect to article.slug
}
console.log(article.contentHtml); // unsafe links and media removed; also `contentMarkdown` and `content` (editor JSON)
```

### Search

```ts
const res = await Sayr.org.kb.search("acme", "reset password", { limit: 5 });
// [{ id, title, slug, collection, snippet, url }], best match first; [] for under 2 characters
```

### Knowledge Base Types

```ts
interface KbArticleSummary {
  id: string;
  title: string;
  slug: string; // unique in the organization
  excerpt: string; // plain text, ~160 characters
  collection: { id: string; name: string; slug: string };
  tags: KbTag[]; // public tags only
  version: number; // published version
  publishedAt: string | null;
  url: string;
}

interface KbArticle extends KbArticleSummary {
  content: unknown | null; // editor JSON
  contentHtml: string;
  contentMarkdown: string;
}
```

---

## Authenticated User (`/me`)

The `/me` namespace acts as the authenticated user: read your profile and
organizations, and create tasks.

> Authentication is required  
> Set a token using `Sayr.client.setToken(...)`.

> **Keep your token on the server.** The `/v1/me` API returns private tasks and labels to
> organization members, so don't use it to power a public site. `Sayr.org` needs no token and only
> returns public data.

### Set Token

```ts
Sayr.client.setToken("********");
```

### Fetch Current User

```ts
const res = await Sayr.me.get();

if (res.success) {
  console.log(res.data.email);
}
```

### List Your Organizations

```ts
const res = await Sayr.me.organizations();

if (res.success) {
  console.log(res.data);
}
```

### Create a Task

```ts
const res = await Sayr.me.createTask({
  orgId: "acme", // organization slug or ID
  title: "Login fails on mobile",
  description: "Steps to reproduce: ...", // Markdown
  priority: "high",
  visible: "public", // omit for a private task
});

if (res.success) {
  console.log(res.data.publicPortalUrl, res.data.visible);
}
```

Needs a key with the `tasks.create` scope.

| Option        | Description                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------ |
| `visible`     | `"private"` (default, organization members only) or `"public"` (anyone)                          |
| `status`      | `backlog`, `todo`, `in-progress`, `done` or `canceled`                                           |
| `priority`    | `none`, `low`, `medium`, `high` or `urgent`                                                      |
| `category`    | Category ID                                                                                      |
| `releaseId`   | Release slug or ID                                                                               |
| `parentId`    | Short ID or ID of the parent task, to create a subtask                                           |
| `labelIds`    | Label IDs. Also needs the `content.manageLabels` scope                                           |
| `assigneeIds` | User IDs of organization members. Also needs the `tasks.assign` scope                            |

If the organization's public page is turned off, the task is created as private even if you ask for
`"public"`. Check `data.visible` for what was stored.

> **Upgrading from 1.1 or earlier:** tasks used to be created as public. They are now private by
> default, whichever SDK version you use. To keep creating public tasks, upgrade to 1.2 (earlier types
> don't have the field) and pass `visible: "public"`.
>
> **Self-hosting?** Servers older than 0.10.0 can only create public tasks. For those, `createTask`
> returns an error and creates nothing unless you pass `visible: "public"`.

---

# Real‑Time Updates (SSE)

Subscribe to public real‑time events using **Server‑Sent Events**:

```ts
Sayr.sse(org.eventsUrl, {
  [Sayr.EVENTS.UPDATE_TASK]: (data) => {
    console.log("Task updated", data);
  },
});
```

Release events: `UPDATE_RELEASES` (a release was created, updated, published,
or its public labels or pull requests changed) and `DELETE_RELEASE` (`data.releaseId`). Treat
them as a signal to refetch with `Sayr.org.release.list` / `get`.

### SSE Features

- Automatic reconnection (native in browsers)
- Lightweight, one‑way streaming
- Typed event constants
- Public‑safe payloads only

---

## Browser Usage (No Bundler)

```html
<script type="module">
  import Sayr from "https://esm.sh/@sayrio/public";

  const res = await Sayr.org.get("acme");

  if (res.success) {
    console.log(res.data);
  }

  // SSE Example
  Sayr.sse("https://example.com/events", {
    UPDATE_TASK: (data) => console.log("Task updated", data),
  });
</script>
```

---

# API Overview

## `Sayr.org` (latest)

Alias for `Sayr.v1.org`.

### Organization

| Method      | Description                 |
| ----------- | --------------------------- |
| `get(slug)` | Fetch a public organization |

---

### Tasks

| Method                     | Description            |
| -------------------------- | ---------------------- |
| `tasks.list(slug, opts?)`  | List tasks (paginated) |
| `tasks.get(slug, shortId)` | Fetch a single task    |

---

### Releases

| Method                              | Description                                 |
| ----------------------------------- | ------------------------------------------- |
| `release.list(slug, opts?)`         | List releases (paginated, filterable)       |
| `release.get(slug, releaseSlug)`    | Fetch a release with its public tasks       |

---

### Knowledge Base

| Method                                   | Description                                         |
| ---------------------------------------- | --------------------------------------------------- |
| `kb.collections(slug)`                   | Public collections that have public articles        |
| `kb.tags(slug)`                          | Public tags in use                                  |
| `kb.articles(slug, opts?)`               | List public articles (paginated, filterable)        |
| `kb.article(slug, articleSlug)`          | Fetch an article with its content (old slugs work)  |
| `kb.search(slug, query, opts?)`          | Search public articles                              |

---

### Comments

| Method                                | Description              |
| ------------------------------------- | ------------------------ |
| `comments.list(slug, shortId, opts?)` | List task comments       |

---

### Labels

| Method              | Description              |
| ------------------- | ------------------------ |
| `labels.list(slug)` | List organization labels |

---

### Categories

| Method                          | Description     |
| ------------------------------- | --------------- |
| `categories.list(slug, order?)` | List categories |

---

## `Sayr.me`

Authenticated user endpoints.

| Method            | Description                            |
| ----------------- | -------------------------------------- |
| `get()`           | Fetch the authenticated user           |
| `organizations()` | List organizations the user belongs to |
| `createTask(input)` | Create a task (private by default)    |

---

# Real‑Time API

## `Sayr.sse(url, handlers)`

Create an SSE connection for public events:

```ts
const conn = Sayr.sse(eventsUrl, {
  UPDATE_TASK: () => {},
});

conn.close();
```

---

## `EVENTS`

Typed SSE event constants:

```ts
Sayr.EVENTS.CREATE_TASK;
Sayr.EVENTS.UPDATE_TASK;
Sayr.EVENTS.UPDATE_TASK_COMMENTS;
Sayr.EVENTS.UPDATE_RELEASES;
Sayr.EVENTS.DELETE_RELEASE;
Sayr.EVENTS.UPDATE_KB_PUBLIC_ARTICLE; // data.articleId
Sayr.EVENTS.UPDATE_KB_PUBLIC_INDEX; // collections, tags or order changed
Sayr.EVENTS.ERROR;
```

---

## TypeScript

This package ships with full TypeScript definitions:

```ts
import type {
  Organization,
  Task,
  Comment,
  Label,
  Category,
  Release,
  ReleaseDetail,
  ReleaseTask,
  ReleaseStatus,
  KbCollection,
  KbArticle,
  KbArticleSummary,
  KbSearchHit,
  KbTag,
} from "@sayrio/public";
```

---

## React Hooks

React bindings are available via:

```ts
import {
  useOrg,
  useTasks,
  useTask,
  useComments,
  useReleases,
  useRelease,
  useKbCollections,
  useKbTags,
  useKbArticles,
  useKbArticle,
  useKbSearch,
} from "@sayrio/public/react";
```

See **`@sayrio/public/react` README** for full hook documentation.

---

## Changelog

### 1.3.0

- Knowledge base: `Sayr.org.kb.collections`, `tags`, `articles`, `article` and
  `search`, with the `KbCollection`, `KbTag`, `KbArticleSummary`, `KbArticle` and
  `KbSearchHit` types. `kb.article` resolves an article's old slugs.
- SSE: `UPDATE_KB_PUBLIC_ARTICLE` and `UPDATE_KB_PUBLIC_INDEX` event constants.
- `RequestOptions.cache` sets the `fetch` cache mode (e.g. `"no-cache"`).
- React: `useKbCollections`, `useKbTags`, `useKbArticles`, `useKbArticle` and
  `useKbSearch` hooks.

### 1.1.0

- `Sayr.org.release.list` now returns `items: Release[]` and `pagination`.
  It previously returned the raw `{ releases, pagination }` object as `items`.
  New `status` filter (one or more statuses) and `order` option (`ReleaseListParams`).
- `Sayr.org.release.get` returns `ReleaseDetail`: the release plus its linked pull
  requests and its public tasks (`ReleaseTask`).
- `Release` type matches the API: adds `descriptionHtml`, `descriptionMarkdown`,
  `leadId` and `url`. `createdBy` is a user ID string. `targetDate` is nullable.
- `Task` adds `url`. `descriptionHtml` and `descriptionMarkdown` are `null` without a
  description. New `UserSummary` type.
- SSE: `UPDATE_RELEASES`, `DELETE_RELEASE`, `UPDATE_RELEASE_STATUS_UPDATES`,
  `UPDATE_RELEASE_COMMENTS` event constants.
- React: `useReleases` and `useRelease` hooks.