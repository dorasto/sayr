# @sayrio/public/react

React bindings for the **Sayr Public SDK**.

These hooks provide a thin, idiomatic React layer on top of
`@sayrio/public`, handling:

- loading & error state  
- automatic cleanup  
- real‑time updates via **SSE (Server‑Sent Events)**

> The core SDK is framework‑agnostic.  
> These hooks are **optional helpers** for React applications.

---

## Installation

Install the core SDK (React hooks are included):

```bash
npm install @sayrio/public
```

or:

```bash
pnpm add @sayrio/public
```

---

## Usage

```ts
import {
  useOrg,
  useTasks,
  useComments,
  useReleases,
  useRelease
} from "@sayrio/public/react";
```

All hooks are **read‑only** and safe to use in the browser.

---

## Hooks

---

### `useOrg(slug)`

Fetches and subscribes to a public organization.

```tsx
import { useOrg } from "@sayrio/public/react";

function OrgHeader() {
  const { data: org, loading, error } = useOrg("acme");

  if (loading) return <span>Loading…</span>;
  if (error) return <span>Error loading org</span>;

  return <h1>{org.name}</h1>;
}
```

#### Returns

```ts
{
  data: Organization | null;
  loading: boolean;
  error: ApiError | null;
}
```

---

### `useTasks(slug, eventsUrl?)`

Fetches tasks for an organization and subscribes to
real‑time updates if an SSE `eventsUrl` is provided.

```tsx
import { useTasks } from "@sayrio/public/react";

function TaskList({ slug, eventsUrl }) {
  const { data: tasks, loading } = useTasks(slug, eventsUrl);

  if (loading) return <span>Loading…</span>;

  return (
    <ul>
      {tasks.map((task) => (
        <li key={task.id}>{task.title}</li>
      ))}
    </ul>
  );
}
```

#### Returns

```ts
{
  data: Task[];
  loading: boolean;
  error: ApiError | null;
}
```

---

### `useComments(slug, shortId, eventsUrl?)`

Fetches and subscribes to comments for a specific task.

```tsx
import { useComments } from "@sayrio/public/react";

function Comments({ slug, task, eventsUrl }) {
  const { data: comments, loading } = useComments(
    slug,
    task.shortId,
    eventsUrl
  );

  if (loading) return <span>Loading…</span>;

  return (
    <ul>
      {comments.map((c) => (
        <li key={c.id}>{c.contentMarkdown}</li>
      ))}
    </ul>
  );
}
```

#### Returns

```ts
{
  data: Comment[];
  loading: boolean;
  error: ApiError | null;
}
```

---

### `useReleases(slug, params?, eventsUrl?)`

Lists an organization's public releases (`params` is the same `ReleaseListParams`
as `Sayr.org.release.list`). With an `eventsUrl`, it refetches on
`UPDATE_RELEASES` / `DELETE_RELEASE`.

```tsx
import { useReleases } from "@sayrio/public/react";

const PARAMS = { status: ["planned", "in-progress", "released"], order: "desc", limit: 50 } as const;

function Changelog({ slug, eventsUrl }) {
  const { releases, loading, error } = useReleases(slug, PARAMS, eventsUrl);

  if (loading) return <span>Loading…</span>;
  if (error) return <span>{error}</span>;

  return (
    <ul>
      {releases.map((release) => (
        <li key={release.id}>
          <a href={release.url}>{release.name}</a> ({release.status})
        </li>
      ))}
    </ul>
  );
}
```

#### Returns

```ts
{
  releases: Release[];
  pagination: Pagination | null;
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
}
```

---

### `useRelease(slug, releaseSlug, eventsUrl?)`

Fetches one release with its public tasks. With an `eventsUrl`, it refetches
when a release or task changes.

```tsx
import { useRelease } from "@sayrio/public/react";

function ReleaseNotes({ slug, releaseSlug }) {
  const { release, loading } = useRelease(slug, releaseSlug);

  if (loading || !release) return <span>Loading…</span>;

  return (
    <article>
      <h2>{release.name}</h2>
      <div dangerouslySetInnerHTML={{ __html: release.descriptionHtml }} />
      <ul>
        {release.tasks.map((task) => (
          <li key={task.id}>
            <a href={task.url}>{task.title}</a> {task.category?.name}
          </li>
        ))}
      </ul>
    </article>
  );
}
```

#### Returns

```ts
{
  release: ReleaseDetail | null;
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
}
```

---

### Knowledge base hooks

`useKbCollections(slug, eventsUrl?)`, `useKbTags(slug, eventsUrl?)`,
`useKbArticles(slug, params?, eventsUrl?)`, `useKbArticle(slug, articleSlug, eventsUrl?)`
and `useKbSearch(slug, query, params?)` wrap `Sayr.org.kb`. With an `eventsUrl`
they refetch, skipping cached responses, when the public knowledge base changes
(`UPDATE_KB_PUBLIC_ARTICLE`, `UPDATE_KB_PUBLIC_INDEX`). `useKbSearch` runs as the
query changes, so debounce the query yourself.

```tsx
import { useKbArticle, useKbArticles } from "@sayrio/public/react";

function HelpCenter({ slug, eventsUrl }) {
  const { articles } = useKbArticles(slug, { limit: 50 }, eventsUrl);
  return (
    <ul>
      {articles.map((article) => (
        <li key={article.id}>
          <a href={`/help/${article.slug}`}>{article.title}</a> {article.excerpt}
        </li>
      ))}
    </ul>
  );
}

function HelpArticle({ slug, articleSlug, eventsUrl }) {
  const { article, loading, error } = useKbArticle(slug, articleSlug, eventsUrl);
  if (loading && !article) return <span>Loading…</span>;
  if (error || !article) return <span>Not found</span>;
  return <article dangerouslySetInnerHTML={{ __html: article.contentHtml }} />;
}
```

Each returns its data (`collections`, `tags`, `articles` + `pagination`,
`article`, or `results`) with `loading`, `error` and `refetch`.

---

## Real‑Time Updates (SSE)

When an `eventsUrl` is provided:

- hooks automatically open an **SSE connection**
- relevant events trigger a refresh
- connections are cleaned up on unmount

You do **not** need to manually manage SSE.

---

## Error Handling

All hooks return typed `ApiError` objects:

```tsx
if (error?.status === 404) {
  return <NotFound />;
}
```

---

## TypeScript

All hooks are fully typed and re‑export core SDK types:

```ts
import type {
  Organization,
  Task,
  Comment
} from "@sayrio/public";
```

---

## Notes

- Hooks are **read‑only**
- No authentication is required
- Hooks are browser‑only (not SSR safe by default)
- For advanced caching or SSR, use the core SDK directly

---

## When *not* to use these hooks

- You need SSR / SSG  
- You use TanStack Query or SWR  
- You want full cache control  

In those cases, use the core SDK:

```ts
import Sayr from "@sayrio/public";
```

---