---
title: GitHub
description: Connect your Sayr organization to GitHub for two-way task and issue syncing
---

Sayr integrates directly with GitHub so your tasks and issues stay in sync across both platforms. You can connect one or more GitHub organizations (or personal accounts) to a Sayr organization, choose which repositories Sayr can access, and configure automatic two-way syncing between Sayr tasks and GitHub issues.

## Connecting a GitHub organization

Before you can sync tasks, you need to link a GitHub installation to your Sayr organization.

1. Navigate to **Settings > Connections > GitHub** inside your Sayr organization.
2. Click the **+** button next to "GitHub connections".
3. If your GitHub account is not yet connected to Sayr, you will be prompted to connect it first under your personal connection settings.
4. Once connected, you will see a list of GitHub organizations and accounts that have the Sayr GitHub App installed. Click **Connect** next to the one you want to link.
5. If the GitHub organization you need is not listed, click **Install to another GitHub account** to install the Sayr GitHub App on a new GitHub organization or personal account.

### Choosing repository access

When you install or configure the Sayr GitHub App on GitHub, you control which repositories Sayr has access to. You can grant access to:

- **All repositories** in the GitHub organization
- **Select repositories** - only specific repositories you choose

This is managed entirely on the GitHub side. To change which repositories are available, click the **three-dot menu** on a connected installation and select **Configure** to open the GitHub App settings.

### Using one GitHub organization across multiple Sayr organizations

A single GitHub organization can be connected to more than one Sayr organization. Each Sayr organization can then sync with different repositories from that same GitHub organization.

For example:
- **Sayr Org A** syncs with `my-github-org/frontend`
- **Sayr Org B** syncs with `my-github-org/backend`

This allows teams to share a GitHub organization while keeping their Sayr workspaces separate.

Each repository's activity goes to the Sayr organization the repository is connected to, and task references in it are read with that organization's prefix. In the example above, `SAY-12` in `frontend` links Org A's task, even if Org B also has a task 12.

## Task syncing

Once a GitHub installation is connected, you can set up task syncing to automatically create GitHub issues from Sayr tasks and vice versa.

### Creating a sync connection

1. Under the **Task syncing** section on the GitHub connections page, click the **+** button.
2. Select a **GitHub repository** from the dropdown. This lists all repositories available from your connected GitHub installations.
3. Select a **Category** to filter which Sayr tasks are synced, or choose **No category** to sync all tasks.
4. Click **Create sync**.

### How syncing works

| Sync configuration | What happens |
|---|---|
| Repository linked to **No category** | Every task created in your Sayr organization creates a corresponding GitHub issue on that repository, and issues created on GitHub create tasks in Sayr. |
| Repository linked to a **specific category** (e.g. "Bug Reports") | Only Sayr tasks with that category create GitHub issues on the linked repository. Issues created on that GitHub repository create tasks in Sayr under that category. |

This gives you fine-grained control over which tasks flow to which repositories.

**Example setup:**

| GitHub repository | Sayr category | Result |
|---|---|---|
| `my-org/app` | No category | All tasks sync to this repo |
| `my-org/docs` | Documentation | Only "Documentation" tasks sync to this repo |
| `my-org/bugs` | Bug Reports | Only "Bug Reports" tasks sync to this repo |

### Managing sync connections

Each sync connection can be individually managed:

- **Enable / Disable** - Toggle syncing on or off without removing the connection. Click the status indicator or use the dropdown menu on a sync entry.
- **Edit** - Change the linked repository or category for an existing sync.
- **Remove** - Permanently delete a sync connection.

## Referencing tasks from GitHub

You can reference Sayr tasks from commit messages, pull request titles and descriptions, issue bodies, issue comments and branch names. Sayr links that activity to the task's timeline.

### Task reference format

A task is shown in Sayr with its key, such as `SAY-42`: your organization's prefix and the task's number. You can reference it in any of these ways:

| Format | Example |
|---|---|
| The task key on its own | `SAY-42` |
| A keyword and the task key | `Ref SAY-42`, `Fixes SAY-42` |
| A keyword and the number | `Ref 42`, `Ref #42`, `Fixes: 42` |

Keywords and prefixes are case-insensitive, so `say-42` and `fixes say-42` work too. A task key on its own only counts when it stands alone: `feature/SAY-42` in a path or `ESSAY-42` inside a word is ignored.

Sayr only reads keys with the prefix of the organization the repository is connected to. If a repository is connected to an organization whose prefix is `SAY`, then `ABC-42` in that repository is ignored. See [Using one GitHub organization across multiple Sayr organizations](#using-one-github-organization-across-multiple-sayr-organizations).

### Supported keywords

| Keyword | Action | Example |
|---|---|---|
| none (task key only) | Links the GitHub activity to the task | `SAY-42` |
| `Ref` / `Sayr` | Links the GitHub activity to the task | `Ref SAY-42`, `Sayr 42` |
| `Fixes` / `Fixed` | Links, and closes the task from an issue or issue comment | `Fixes SAY-15` |
| `Closes` / `Closed` | Same as `Fixes` | `Closes 15` |
| `Resolves` / `Resolved` | Same as `Fixes` | `Resolved #8` |
| `Blocked by` | Marks a blocking relationship (coming soon) | `Blocked by SAY-30` |

You can reference several tasks in one message:

```
feat: add dark mode support

Fixes SAY-42
Ref SAY-18
```

### Branch names

A branch whose name contains a task key is linked to that task when it's pushed, and the branch shows on the task's timeline. These all link to `SAY-42`:

```
SAY-42
say42
feature/SAY-42-dark-mode
fix/say_42
```

### Commit references

When you push commits to a connected repository, Sayr scans each commit message for task references. Each referenced task gets the commit on its timeline, with the SHA, the message and a link to GitHub. Commits on a branch named after a task are linked to that task even without a reference.

Commits only link. A commit doesn't change a task's status, even with `Fixes`: the task is closed when the pull request is merged.

### Pull request linking

When a pull request's branch name, title or description references a task, Sayr links the PR to that task. The linked PR shows on the task's timeline with its number, title, branches and status. A pull request is linked to one task: the one in its branch name if there is one, otherwise the first task it references.

Sayr tracks the full lifecycle of a linked pull request:

- **Opened**: the PR is linked to the task and appears on the timeline.
- **Synchronized**: new commits pushed to the PR are tracked on the task's timeline.
- **Merged**: the task is marked as **Done** and the merge is recorded on the timeline. This happens for any linked PR; it doesn't need a closing keyword.
- **Closed without merging**: the close is recorded on the timeline and the task's status doesn't change.

### Comment syncing

Comments made on linked GitHub issues or pull requests are automatically synced to the corresponding Sayr task as comments. If the GitHub commenter has their GitHub account connected to Sayr, the comment is attributed to their Sayr user. Otherwise, it appears with their GitHub username and a link to the original comment.

### Visibility

Timeline entries and synced comments respect the privacy of the source repository. Activity from **private** repositories is marked as internal and only visible to organization members, while activity from **public** repositories is visible on the public task view as well.

## Removing a GitHub connection

To disconnect a GitHub installation from your Sayr organization:

1. Click the **three-dot menu** on the installation under "GitHub connections".
2. Select **Remove**.

This removes all linked repository syncs for that installation within Sayr. It does not uninstall the GitHub App from your GitHub organization. To fully uninstall, use the **Configure** option to manage the app in GitHub's settings.

