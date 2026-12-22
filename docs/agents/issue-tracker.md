# Issue tracker: Sayr platform

Issues and tasks for this repo live on **Sayr itself** — the `platform` organization at
<https://platform.sayr.io>. This repo is Sayr's own source, so we dogfood our own tracker.

The GitHub repo (`dorasto/sayr`) is a **downstream mirror**. Do not create, label, or close
GitHub issues on the assumption they will reach Sayr — they will not. The GitHub integration
(`apps/worker/github/`) links **pull requests, commits, and comments** back to Sayr tasks via
keywords (`fixes`, `closes`, `resolves`, `blocked by`, `ref`, `sayr`); it does **not** sync
issues in either direction.

## Keep the tasks you work on up to date

Agents can write to the tracker through the Sayr MCP (`create_comment`, `update_task`, …) or the
logged-in `sayr` CLI. While working on a task:

- **Status:** move it to `in-progress` when you start. Don't close it yourself if the PR is linked
  (see below): the GitHub integration does that.
- **Let GitHub do the linking:** a PR whose title or body references the task (`Ref 118`), or a
  commit pushed straight to a release branch with the reference, shows up on the task's timeline
  automatically, and **merging a linked PR marks the task done**. So don't post "PR opened" /
  "merged" comments or set `done` after a linked merge; check the task's timeline shows the PR
  instead. Only step in when the link is missing (then add the reference, or update the task by hand).
- **Comments:** post when something a reader would care about happens that GitHub won't show: a
  decision made, a blocker hit, something deferred to another task. One short comment per event.
  Don't narrate every step, restate the task description, or post anything a reader can't act on.
- **Public vs internal:** comments are public by default, and public tasks are read by people
  outside the team. Anything dev-heavy (file paths, schema/table names, implementation detail,
  type-check output, branch internals) goes in an **`internal`** comment (`visibility: "internal"`).
  Public comments stay short and user-facing.
- **Ask first** before creating or deleting tasks, publishing or deleting a release, or changing a
  task you aren't working on.

Release status updates (`create_release_status_update`) follow the same public/internal rule.

## Reading a task

A task URL looks like `https://platform.sayr.io/<shortId>` — e.g. `https://platform.sayr.io/31`.
The page is client-rendered, so fetching the URL directly gives you an empty shell. Use the
public REST API instead:

```bash
# The task itself
curl -s "https://api.sayr.io/v1/organization/platform/tasks/31"

# Its comments
curl -s "https://api.sayr.io/v1/organization/platform/tasks/31/comments"
```

Both return the standard `ApiResult<T>` envelope — `{ success, data, error }`. Always check
`success` before using `data`.

Other useful read endpoints on the same base (`https://api.sayr.io`):

| Endpoint | Returns |
| --- | --- |
| `/v1/organization/platform` | Org metadata |
| `/v1/organization/platform/tasks` | Task list (paginated) |
| `/v1/organization/platform/tasks/<shortId>` | One task |
| `/v1/organization/platform/tasks/<shortId>/comments` | Comments on a task |
| `/v1/organization/platform/labels` | Available labels |
| `/v1/organization/platform/categories` | Available categories |
| `/v1/organization/platform/releases` | Releases |

Only **public** tasks are visible through this API. Prefer the Sayr MCP (`get_task`) or the
logged-in `sayr` CLI (see the `read-tasks` skill), which also see private tasks; the anonymous
API is the fallback when neither is available.

### Descriptions are ProseKit JSON, not markdown

`data.description` is a ProseMirror/ProseKit document (`{ type: "doc", content: [...] }`), not a
string. Walk the node tree and concatenate `text` nodes to read it as prose. See
`apps/worker/github/markdownToProsekit.ts` for the reverse conversion.

## Task identifiers

Displayed identifiers are `formatTaskKey(orgShortId, taskShortId)` from `@repo/util` — e.g.
`SAY-31`. The API and route params take the raw numeric `shortId` (`31`). See the "Task
identifiers" section of `AGENTS.md`.

## When a skill says "publish to the issue tracker"

Draft the ticket as markdown in your response and ask before creating it (see "Ask first" above).

## When a skill says "fetch the relevant ticket"

Ask for the task URL if you do not have one, then `curl` the two endpoints above.
