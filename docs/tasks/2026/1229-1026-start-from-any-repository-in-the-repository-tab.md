---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity, user-experience]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/1229-1026-start-from-any-repository-in-the-repository-tab
created_at: 2026-12-29T01:26:23Z
updated_at: 2026-12-29T02:26:48Z
---

# feat: start a session from any repository the account can see, from the Repository tab

## Overview

The Repository tab of the new-session screen
(`frontend/packages/apps/web/src/features/new-session/tabs/RepositoryTab.tsx`)
lists only repositories with a clone on this machine, and an empty list just
points to the Directory tab. The server can now start a session from
`owner/repo` and clone it into Delta's home meanwhile (`repository` in a
new-session send, `docs/guides/api/sends.md`), asks whether to trust a
repository before cloning it (`POST /api/launch-trust` with `repository`),
and the page shows such a session while it prepares. This change opens that
path from the Repository tab: a person can pick a repository they have no
clone of, type a first message and send, and the rest happens on its own.

## Specification

### Server: listing and finding repositories on GitHub

Through the existing `gh` gateway (`backend/crates/gateway/gh-cli`, which
already runs `gh api graphql`), three operations, each behind its own
endpoint under `/api/github/repositories` (names may follow the existing
`/api/prs` style; document whatever you choose in
`docs/guides/api/workdirs.md` beside `GET /api/repositories`):

- **Recent** — the 30 most recently pushed repositories the account can see,
  archived ones left out, with `nameWithOwner`, `diskUsage` (KB),
  `pushedAt`, the default branch name, and whether there are more. One query:

  ```graphql
  query {
    viewer {
      login
      organizations(first: 100) { nodes { login } }
      repositories(first: 30, isArchived: false, orderBy: {field: PUSHED_AT, direction: DESC},
        affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER],
        ownerAffiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER]) {
        pageInfo { hasNextPage }
        nodes { nameWithOwner diskUsage pushedAt defaultBranchRef { name } }
      }
    }
  }
  ```

  The viewer's login and organizations are kept (in memory, for the server's
  life) to scope searches.
- **Search** — the top 30 matches for typed text, same fields:

  ```graphql
  query($q: String!) {
    search(type: REPOSITORY, query: $q, first: 30) {
      repositoryCount
      pageInfo { hasNextPage }
      nodes { ... on Repository { nameWithOwner diskUsage pushedAt defaultBranchRef { name } } }
    }
  }
  ```

  `$q` is `<text> in:name user:<login> org:<org>… fork:true archived:false
  sort:updated-desc`. When the text is `owner/partial`, split it: the owner
  becomes `user:<owner>` and the scope qualifiers are dropped. Answers are
  cached briefly (a minute) per query, so repeating a search does not ask
  GitHub again.
- **Lookup** — one repository named by `owner/repo` or a GitHub URL
  (`https://github.com/owner/repo`, with or without `.git` or a trailing path),
  so a repository outside the account's scope can still be opened:

  ```graphql
  query($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) { nameWithOwner diskUsage isEmpty defaultBranchRef { name } }
  }
  ```

  A missing or invisible repository (`NOT_FOUND`) is a `404` with a code of
  its own, not a server error.
- Each answer also says, per repository, whether Delta already has its clone
  (in Delta's home or any clone it knows), so the page can tell when a clone
  will be needed.
- `gh` missing or not logged in: the endpoints answer with a code that says
  so (the PR tab already detects this; reuse that), and the page shows its
  guidance.
- Unit tests feed the gateway canned `gh` output (CI cannot reach GitHub's
  GraphQL); the query documents above are the contract.

### Page: the Repository tab

- On open, the tab shows the repositories Delta knows (as today), and fetches
  the recent 30 in the background, shown below them, without duplicates.
  Loading and failure are shown in place; a failure does not hide the known
  repositories.
- Typing filters what is shown at once (substring, known and recent alike)
  and, once typing stops for 300 ms, searches GitHub and shows its results.
  When there are more matches than shown, say so and suggest typing more; no
  "load more" or infinite scroll.
- Pasting `owner/repo` or a GitHub URL looks that repository up and offers
  it; not found says so and suggests checking `gh`'s access.
- A repository with no commits (no default branch) cannot be picked; say why.
- Whether a clone exists is not shown on each row. When a clone will be needed
  and the repository's `diskUsage` is 500 MB or more, a notice near the
  composer says "This repository is large (about 1.8 GB), so the first setup
  takes a while." with the size rounded; no dialog, nothing when a clone
  exists or the repository is smaller.
- Picking a repository with a clone Delta knows keeps today's behaviour
  (including choosing between several clones). Picking one without a clone
  makes the send a new-session send with `repository`. Before sending, the
  page asks the launch-trust question for the repository the way it asks for
  a workdir today (`confirmLaunchTrust.ts`); confirming sends with the
  repository-trust confirmation; cancelling sends nothing.
- `gh` missing or logged out: show that, with the way to fix it and the
  Directory tab as the other way to start; the known repositories stay.

### Shared with the PR tab change

A change to the PR tab is made at the same time and needs the same two pieces. To keep the two
changes from colliding, put them exactly here, with these names, and keep them free of anything
tab-specific:

- the large-repository notice: `frontend/packages/apps/web/src/features/new-session/LargeRepositoryNotice.tsx`,
  `export function LargeRepositoryNotice({ diskUsageKb }: { diskUsageKb: number })`, rendering nothing below
  500 MB (`500 * 1024` KB), with the threshold exported as `LARGE_REPOSITORY_KB`;
- the agent-settings confirmation on the session screen (diff, **Start**, **Don't start**, calling
  `POST /api/sessions/{id}/agent-settings/confirm` with the commit shown and `.../refuse`), in
  `frontend/packages/apps/web/src/features/session-start/AgentSettingsConfirmation.tsx`, shown wherever the
  session screen shows a starting session when its row has `agent_settings_confirmation`.

### Docs

- `docs/guides/api/workdirs.md` for the new endpoints, and the user guide's
  section on starting a session (`docs/guides/install/README.md` or wherever
  the new-session screen is described) for picking a repository without a
  clone and the large-repository notice.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Gateway tests with canned `gh` output: recent (archived left out, more
      flag), search (scope qualifiers, `owner/partial` split, fork and archived
      qualifiers), lookup (`owner/repo`, URL forms, `NOT_FOUND` → 404 code),
      and the cache answering a repeated search without a second `gh` call.
- [x] Endpoint tests: each answer marks repositories Delta already has a clone
      of; `gh` unavailable answers with its code.
- [x] Page tests: known repositories shown at once and recent ones appended
      without duplicates; typing filters at once and searches after 300 ms;
      pasting a URL looks it up; a repository with no default branch cannot be
      picked; the large-repository notice appears only for a needed clone of
      500 MB or more; picking a repository without a clone sends `repository`
      after the trust question, and cancelling the question sends nothing;
      `gh` unavailable shows its guidance and keeps the known repositories.
- [x] Page tests: a session reporting `agent_settings_confirmation` shows the
      diff; Start calls confirm with the commit shown; Don't start calls
      refuse.
- [x] Today's flow for a repository with a clone is unchanged (existing tests
      pass unmodified).

## Out of scope

- The PR tab (a separate change removes its "No local clone" path).
- Shallow or partial clones.
