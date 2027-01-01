# Providers, launch options, prompt templates, version and storage (`/api/*`)

## Overview

The REST routes behind the Settings screen and the provider selector: which
agent providers this host can launch and what each of them can do, the registry
of custom launch options a session can be started with, the registry of prompt
templates the composer inserts from, the server's own version string for the
browser footer, the newer published release it last found and the desktop
app's download and install of it and restart into it, the inventory of where
the server keeps its files, the cleanup of leftover worktrees, Delta's own
clones of repositories and migration snapshots (removing old sessions in
bulk, the Storage category's third cleanup, is in
[sessions.md](sessions.md#post-apisessionsprune)), and erasing everything
Delta left on the machine, which stops the server.
Applying a launch option to a session is part of a `new_session` send
([sends.md](sends.md#post-apisends)); conventions and error semantics are in
[README.md](README.md).

## Providers

### `GET /api/providers`

Report the launch availability and capability profile of every known agent
provider (Claude, Codex). The new-session provider selector disables an
unavailable provider and shows the reason, so a user cannot pick a provider that
would fail at spawn; the workspace reads the capability profile to gate
provider-specific surfaces (the terminal pane vs the comms-log pane, and the
vocabulary the Settings launch-option form tells the user to write in). Always
**200**: a missing binary is data (`available: false`), never an error.

- **200**:

  ```json
  {
    "providers": [
      {
        "provider": "claude",
        "available": true,
        "detail": null,
        "capabilities": {
          "has_terminal": true,
          "has_comms_log": false,
          "has_allow_for_session": false,
          "launch_option_style": "cli_flag"
        }
      }
    ]
  }
  ```

  - `available` reports whether the provider's configured launch binary is
    present on the server host (binary presence only). `detail` carries a
    human-readable reason when `available` is `false`, `null` otherwise.
  - `capabilities` is the provider's static, UI-relevant capability profile —
    present even for an unavailable provider:
    - `has_terminal` — the provider offers a terminal the browser can attach
      to; its sessions get the terminal pane (`/pty`).
    - `has_comms_log` — the browser can inspect the frames Delta exchanges
      with this provider; its sessions get the comms-log pane (`/comms`).
      Complementary with `has_terminal`, not independent — see
      [live-channels.md](live-channels.md).
    - `has_allow_for_session` — the provider understands a permission decision
      scoped to the whole session (`allow_for_session`), not just the one
      request being answered; its approval notices offer that extra button.
      Sending the value to a provider whose flag is `false` is a
      `400 permission_decision_unsupported` (see
      [sends.md](sends.md#post-apipermissionsiddecision)), so a client that
      cannot resolve the capability must not offer the control.
    - `launch_option_style` — how the provider reads a registered launch
      option's `(name, value?)` pair: `cli_flag` (`name` is a command-line
      flag, e.g. `--permission-mode`) or `request_field` (`name` is a field of
      the provider's session-start request, e.g. Codex's `model`).

## Launch options

A launch option is a flat `(label?, name, value?)` record naming one custom
agent startup setting. `name` and `value` are read in the provider's own
vocabulary — a CLI flag and its argument for Claude (`--plugin-dir
/opt/plugins`), a session-start request field and its value for Codex (`model`
= `gpt-5`) — which is what `launch_option_style` above tells the form to ask
for. The registry is provider-scoped: the session-start picker only offers
options whose `provider` matches the session being started.

Most rows are the user's own. Some are **built in**: Delta declares a short
catalog of the combinations in daily use per provider (Claude `--model opus`,
Codex `approvalsReviewer auto_review`, …) and materializes it into the registry
at startup, so those rows are already there the first time Settings is opened —
and come back by themselves after a database reset. A built-in is an ordinary
row in every way that matters to a client: an ordinary `id` that a session-start
selection carries like any other. What differs is ownership of its content —
`label`, `name` and `value` come from Delta's catalog — so it cannot be deleted
(`409`, below), while its `default_enabled` flag is the user's to set like any
other row's. `builtin` marks these rows. Building on one means duplicating it
into a row of your own; there is no endpoint for editing, adding to or hiding
the catalog.

A few options do not configure the agent so much as switch its own safety
mechanisms off — Claude's `--dangerously-skip-permissions` (or
`--permission-mode bypassPermissions`), Codex's `sandbox = danger-full-access`,
`approvalPolicy = never` (including the granular object form with its
sandbox/rules gates off), and the same two settings written inside a `config`
value, in either of Codex's spellings. Those rows are flagged **`dangerous:
true`** on every response that carries a launch option. They stay perfectly
registrable and selectable per session; what they may never be is *silent*:

- the server refuses to set `default_enabled` on such a row — both `POST` (with
  `default_enabled: true`) and `PATCH` (turning it on) answer `400`,
  `code: launch_option_rejected`. Turning it *off* is always allowed, so a row
  registered before this rule can be disarmed;
- no shipped built-in is dangerous, so startup reconciliation — which preserves
  `default_enabled` — can never resurrect a pre-checked bypass;
- a client is expected to mark the row and **never pre-check it** — including
  when a stored row still says `default_enabled: true` — and to offer its
  default-enabled control only as the way to clear such a stale flag, never as a
  way to set one.

`dangerous` is derived per response from `(provider, name, value)` read in the
provider's own vocabulary rather than stored, so a row registered before a
spelling was recognised starts being flagged as soon as the server learns it.

Rows that share a `(provider, name)` are candidate values of one setting, and
whether that setting takes one value or several is the provider's vocabulary.
When it takes one, its rows form an exclusive **choice group**, and every
response that carries a launch option says so in **`choice_group`** — the
group's key (today the shared `name`), or `null` for an independent option.
A client groups rows by `choice_group` and never by `name`: the grouping rule
stays on the server, which can later group differently-named rows without a
client change. The server enforces what a group implies:

- a session start selecting two rows of one group fails the send (`400`,
  `code: launch_option_rejected`, naming both rows) before anything is created,
  on every provider;
- a group holds at most one default: `POST` with `default_enabled: true` and a
  `PATCH` turning it on both answer `400`, `code: launch_option_rejected`
  (naming the row that holds the default) when another row of the group already
  has it. Clearing is always allowed, and the server never flips a sibling
  itself — switching a group's default is two requests, clear then set. Rows
  stored before this rule may still both say `default_enabled: true`, so a
  client takes the first one in list order.

Per provider:

- **Claude** — `name` is a CLI flag, and a flag is single-valued (`--model`,
  `--permission-mode`, …) unless it is one of the repeatable ones: `--add-dir`,
  `--allowedTools` / `--allowed-tools`, `--disallowedTools` /
  `--disallowed-tools`, `--betas`, `--file`, `--mcp-config`, `--tools`,
  `--plugin-dir` and `--plugin-url`. So the shipped `Opus` / `Fable` / `Sonnet`
  rows and any `--model` row you register form one `--model` group.
- **Codex** — `name` is a session-start request field, and a field can only be
  set once, so every name is single-valued except `config`, which is not one
  setting but a JSON object holding many: **several
  `config` rows may be selected together and are deep-merged** into the one object
the request carries: nested tables merge key by key, and
`sandbox_workspace_write.writable_roots` — a set of paths, where two rows each
naming their machine's roots mean both — is unioned in selection order without
repeating an entry. That is what lets Delta's shipped `Config: reasoning
summary` row be ticked alongside a row carrying your own machine-specific
writable roots. Only a genuine disagreement is refused — two different values
for one setting, a scalar against a table, two different lists under any key
*other* than `writable_roots` (an ordered list such as an MCP server's `args` is
a sequence, not a set, so splicing two together would produce a value neither
row asked for), or one setting written in both of Codex's spellings (the dotted
key `sandbox_workspace_write.writable_roots` and the nested table) — and then
the `400` names every conflicting key path at once, so the whole list can be
fixed in one pass.

Delta adds one entry of its own to that merged object. A Codex session running
in a worktree Delta created needs the worktree's real git directory to be
writable or git commands inside it raise approval prompts, so
`<repo-root>/.git` is appended to whatever `writable_roots` the merged `config`
states — under the spelling it used — and added as that key when it states
none. Everything you wrote is kept: the grant is one added path, never a
replacement, and it is skipped when the path is already listed.

### `GET /api/launch-options`

List the registered launch options for the Settings screen to manage: the rows
Delta ships first, in catalog order, then the user's own newest first. The
leading built-in block is fixed-length, so a built-in's position never moves as
the user adds or removes their own rows.

- **200**:

  ```json
  {
    "launch_options": [
      {
        "id": 1,
        "label": "plugins",
        "name": "--plugin-dir",
        "value": "/opt/p",
        "default_enabled": true,
        "created_at": "2026-01-01T00:00:00Z",
        "provider": "claude",
        "builtin": false,
        "dangerous": false,
        "choice_group": null
      }
    ]
  }
  ```

  `label` and `value` are `null` when absent (a valueless option carries no
  `value`). `default_enabled` marks the option to start pre-checked in the
  session-start picker. `provider` is `claude` or `codex`. `builtin` is `true`
  for a row Delta ships and `false` for one the user registered; the catalog key
  behind a built-in is internal and never on the wire. `dangerous` is `true` for
  an option that switches the agent's own safety mechanism off (see above): mark
  it, never pre-check it, and let its default-enabled control clear a stale flag
  but never set one. `choice_group` is the exclusive group the row belongs to
  (see above) — `"--model"` on every Claude `--model` row, `null` on a
  repeatable row such as `--plugin-dir` or a Codex `config` row: render a group
  as one single choice, with an explicit "none of these" option, and group by
  this field, never by `name`. A group of one row can stay a plain toggle —
  unticking it already means "none of these" — while the rules above still
  apply to it once a sibling is registered.

### `POST /api/launch-options`

Register a launch option.

Request:

```json
{
  "label": "plugins",
  "name": "--plugin-dir",
  "value": "/opt/p",
  "default_enabled": true,
  "provider": "claude"
}
```

- `name` (required) — what the option is called in the provider's vocabulary.
  Must be non-blank. Validation stops there deliberately: what a name *means* is
  the provider's business, so the server neither parses it nor assumes a flag
  syntax.
- `label` (optional) — a human-friendly note for the row.
- `value` (optional) — the option's argument or value. Omit it for a valueless
  option.
- `default_enabled` (optional, default `false`) — start the option pre-checked.
- `provider` (optional) — `claude` or `codex`. Omitted means `claude`, keeping
  clients that predate per-provider launch options working unchanged.

`label` and `value` are stored verbatim apart from trimming surrounding
whitespace; an all-blank optional is treated as absent rather than as an empty
string.

- **201 Created** — the created record, so the client can render it without a
  refetch:

  ```json
  {
    "id": 1,
    "label": "plugins",
    "name": "--plugin-dir",
    "value": "/opt/p",
    "default_enabled": true,
    "created_at": "2026-01-01T00:00:00Z",
    "provider": "claude",
    "builtin": false,
    "dangerous": false,
    "choice_group": null
  }
  ```

  `builtin` is always `false` here: anything registered through this endpoint is
  the user's own row. There is no way to create a built-in. `dangerous` and
  `choice_group` are the server's verdicts on the `(provider, name, value)` just
  registered.

- **400** — a blank `name`.
- **400** (`code: launch_option_rejected`) — `default_enabled: true` on an option
  that switches the agent's own safety mechanism off, or on a row whose choice
  group already has a default (see above). The same option with
  `default_enabled: false` (or omitted) is created normally.

### `PATCH /api/launch-options/{id}`

Set a registered option's `default_enabled` flag in place. Updating in place
preserves the option's `id` and `created_at` (a delete-and-recreate would churn
both); `name`, `value`, `label` and `provider` are immutable through this
endpoint.

This applies to a built-in exactly as it does to the user's own row: ticking
`default_enabled` on a shipped option is the point of shipping it, and it is the
one field of a built-in that is not Delta's.

Request:

```json
{ "default_enabled": false }
```

- **200** — the updated record, in the same shape as the create response.
- **400** (`code: launch_option_rejected`) — `default_enabled: true` on an option
  flagged `dangerous`, or on a row whose choice group has its default on another
  row (see above; clear that row first). `false` is always accepted, which is how
  such a row is disarmed.
- **404** — no launch option with that id. An unknown id answers `404` even for
  `default_enabled: true`: there is no row to classify.

### `DELETE /api/launch-options/{id}`

Remove a registered launch option.

- **204 No Content** — the option is gone. Deleting an unknown id is a no-op, so
  this is idempotent and never answers `404`.
- **409 Conflict** (`code: launch_option_builtin`) — the option is **built in**
  (`builtin: true`) and stays registered. Delta's declared catalog owns those
  rows, so a removed row would simply reappear at the next startup; a built-in
  that does not suit is left unticked, and registering your own row is the
  supported way to differ.

## Prompt templates

A prompt template is a `(label, text)` record naming one reusable block of
instruction text — the long instructions a user would otherwise retype or paste
into the composer ("once CI is green, merge and then update the plan doc…").
`label` names it in the picker; `text` is what gets inserted into the composer at
the cursor.

Unlike launch options the registry is **global**: the text is prose addressed to
whichever agent is driving the session, not argv or a session-start request
field, so there is no `provider` and the same template is offered on every
session. Delta never interprets the text — there are no placeholders and no
variable expansion.

`text` is stored verbatim, including leading and trailing whitespace and
newlines: a template may deliberately end with a newline, and that is exactly
where insertion makes it matter. Trimming happens only to decide whether a
submitted `label` or `text` is blank.

### `GET /api/prompt-templates`

List the registered templates, oldest first (`created_at` ascending, `id`
ascending on ties). Registration order is stable, so editing a template never
moves it in the list.

- **200**:

  ```json
  {
    "prompt_templates": [
      {
        "id": 1,
        "label": "Merge when green",
        "text": "Once CI is green, merge and then update the plan doc.\n",
        "created_at": "2026-01-01T00:00:00Z",
        "updated_at": "2026-01-02T00:00:00Z"
      }
    ]
  }
  ```

  `updated_at` equals `created_at` until the template is first edited.

### `POST /api/prompt-templates`

Register a prompt template.

Request:

```json
{
  "label": "Merge when green",
  "text": "Once CI is green, merge and then update the plan doc.\n"
}
```

- `label` (required) — what the template is called in the picker. Must be
  non-blank.
- `text` (required) — the body inserted into the composer. Must be non-blank.

Response:

- **201 Created** — the created record, so the client can render it without a
  refetch:

  ```json
  {
    "id": 1,
    "label": "Merge when green",
    "text": "Once CI is green, merge and then update the plan doc.\n",
    "created_at": "2026-01-01T00:00:00Z",
    "updated_at": "2026-01-01T00:00:00Z"
  }
  ```

- **400** — a `label` or `text` that is empty or nothing but whitespace. A body
  that is *surrounded* by whitespace is not blank and is accepted as written.

### `PATCH /api/prompt-templates/{id}`

Replace a registered template's content in place. Both fields are required —
this is a full replacement of the editable content, not a partial patch, so a
client cannot blank one by omitting it. The template's `id` and `created_at` are
preserved (a delete-and-recreate would churn both and move the row to the end of
the list), and `updated_at` is re-stamped.

Request:

```json
{ "label": "Merge when green", "text": "Merge once CI is green.\n" }
```

- **200** — the updated record, in the same shape as the create response.
- **400** — a blank `label` or `text`, as on the create.
- **404** — no prompt template with that id.

### `DELETE /api/prompt-templates/{id}`

Remove a registered prompt template.

- **204 No Content** — the template is gone. Deleting an unknown id is a no-op,
  so this is idempotent and never answers `404`.

## Server version

### `GET /api/version`

Return the Delta workspace version, pre-formatted for the browser footer. The
server owns the format so the browser never has to parse the base version and
the commit apart: by [build origin](../development/README.md#build-origin), a
`release` build answers `v<version>` and a `local` build, in any profile,
`v<version>+dev.<short-sha>` (`+dev` is SemVer build metadata, deliberately not
the `-dev` pre-release form).

- **200**:

  ```json
  { "version": "v0.2.1" }
  ```

### `GET /api/latest-release`

Return a published release newer than the running server, for the notice next
to the version in the browser footer. The answer comes from memory: the server
asks GitHub (`GET https://api.github.com/repos/x7c1/delta/releases/latest`,
which never returns drafts or pre-releases) in the background, a few seconds
after it starts and then every 6 hours, and keeps the last verdict. The request
itself never reaches GitHub.

A release counts as newer only when its tag is `v<semver>` and that version is
strictly greater, by SemVer precedence, than the server's base version (build
metadata dropped, so a local build `v0.5.0+dev.<sha>` is told only about a
release above `0.5.0`). `version` is rendered like a release build's
[`GET /api/version`](#get-apiversion) (`v0.6.0`); `url` is the release's page,
always under `https://github.com/x7c1/delta/releases/`.

`newer` is `null` whenever there is nothing to tell: the server has not checked
yet, the last check found it up to date, the check is turned off
(`DELTA_RELEASE_FEED_URL` set to the empty string — see the
[development guide](../development/README.md#backend-backend)), or every check
so far failed. A failed check (offline, DNS, timeout, a non-2xx answer such as
GitHub's 403 rate limit, unparsable JSON, a tag that is not SemVer, a page
outside the prefix above) logs one `warn` naming the feed's URL and the
cause, and keeps the previous verdict; it is never an error here. Always
**200**.

`offer` says what the browser may show next to the notice, decided by who
launched the server, where it was built (`DELTA_BUILD_ORIGIN` at compile
time — see the [development guide](../development/README.md#build-origin)),
and whether `newer` has an asset this platform may download:

| `offer` | Server | The footer shows |
|---------|--------|------------------|
| `update` | the desktop app, built by the release workflow, when `newer` has an asset it may download (none of the `update_unsupported` cases below) | an **Update** control ([`POST /api/latest-release/download`](#post-apilatest-releasedownload)) |
| `rebuild` | the desktop app, built locally | a hint that it is updated by rebuilding it (`make desktop`) |
| `none` | the CLI server (the browser version), a desktop app built by the release workflow that could not set up its HTTPS client (`update_unavailable` below), or one whose `newer` has nothing this platform may download (`update_unsupported` below) | the notice and its link only |

`installs` is `true` when this app installs a ready download itself
([`POST /api/latest-release/install`](#post-apilatest-releaseinstall)): a
desktop app built by the release workflow, on Linux, and on macOS where it
can replace itself. Everywhere else it is `false`, and a ready download stays
as it is. On macOS the app finds out once, when it starts, without writing
anything, whether it runs from a `Delta.app` the user may write next to: not
when it is not in an app bundle, runs from a read-only copy macOS made of it
(App Translocation: opened from its disk image or the Downloads folder
without being moved), the user may not write to the directory its
`Delta.app` is in, or someone else may (it is owned by neither the user nor
root, or, without the sticky bit, everyone or a group other than `wheel` /
`admin` may write to it). There `installs` is `false`, and once the download is
ready the response carries `install_unavailable`.

`install_unavailable` is present only then — `installs` `false` on macOS for
one of the reasons above, and `newer`'s download `ready` — and absent
otherwise: `{ "error", "manual" }`, where `error` says why the app does not
install the update itself (for a translocated copy, to move Delta to
`/Applications`) and `manual` is the way by hand (below). The footer shows
both instead of Install.

`download` is the state of `newer`'s download once one has been asked for, and
`null` otherwise (including a download of an older release than `newer`):

- `{ "state": "downloading", "version", "received_bytes", "total_bytes" }` —
  the transfer is running; `total_bytes` is `null` when the answer did not
  state a size.
- `{ "state": "ready", "version" }` — downloaded and verified against its
  sha256 and the release's signature, waiting to be installed.
- `{ "state": "unavailable", "version", "error" }` — the release cannot be
  updated to in the app: it carries no signature of this platform's asset, or
  the signature does not verify the downloaded file. Nothing was kept; `error`
  names the cause with its whole chain. The footer shows it with the release
  page, for updating by hand; there is no retry.
- `{ "state": "failed", "version", "error" }` — nothing was kept; `error`
  names the cause with its whole chain.

`install` is the state of `newer`'s install once one has been asked for, and
`null` otherwise — including after the user dismissed the password dialog,
which leaves the download `ready`:

- `{ "state": "installing", "version" }` — the installer runs, including,
  on Linux, while the system asks for an administrator's password.
- `{ "state": "installed", "version" }` — installed over the running app,
  or (Linux) the helper found that version or a newer one installed already
  (from a terminal, say) and installed nothing;
  [`POST /api/latest-release/restart`](#post-apilatest-releaserestart) starts
  the new version. The download stays `ready`.
- `{ "state": "rejected", "version", "error" }` — the installer rejected the
  file itself: not a regular file, not matching the release's digest (or the
  release stating none), or not Delta at the requested version (on Linux, not
  `delta-desktop`; on macOS, a disk image that does not hold exactly one
  `Delta.app` of bundle identifier `io.github.x7c1.delta` at that version);
  `error` is the installer's one-line reason, followed by the error it met,
  when it has one. The server removed the
  file and `download` is `null` again, so the next step is
  [downloading the release again](#post-apilatest-releasedownload), which
  clears this state. There is no `manual`: a file that failed the
  check is not to be installed by any means.
- `{ "state": "failed", "version", "error", "manual" }` — the installer
  could not check or install the file for another reason (on Linux, GitHub
  out of reach or refusing the request, `dpkg` or `apt-get` failing; on
  macOS, the file not copied to a private working directory to be checked,
  `hdiutil` or `ditto` failing, the mounted disk image's contents not
  listed, or the bundle not renamed into place); `error` is the
  installer's one-line reason, followed by the error it met, when it has one.
- `{ "state": "unavailable", "version", "error", "manual" }` — Delta
  cannot install updates itself on this machine. On Linux: `pkexec` or the
  helper is missing, no polkit authentication agent is running, or the user
  is not authorized. On macOS: the app does not run from an app bundle, runs
  from a read-only copy macOS made of it (App Translocation: opened from its
  disk image or the Downloads folder without being moved; `error` says to
  move Delta to `/Applications` first), the user may not write to the
  directory its `Delta.app` is in or someone else may, or `hdiutil` is
  missing. All but the last are found at startup too
  (`install_unavailable` above), where the footer offers no Install, so an
  install from the footer ends this way only when they changed since the
  app started. The footer offers a
  retry beside `manual` on Linux only: on macOS the reason does not change
  by trying again.

`manual` is how the user installs the verified file by hand, tagged by
`kind`. It depends on nothing but the file, so it works even when the in-app
install does not:

- `{ "kind": "command", "check", "install" }` (Linux) — commands to run in a
  terminal outside Delta (not a Delta session's pane, which agents can type
  into; see the [security guide](../security.md#linux)). `check` lists the
  commands that check the file first: `sha256sum <path>`, whose output must
  match the digest on the release page, and
  `minisign -Vm <path> -P <release public key>`, which checks it against
  the signature Delta kept beside it. `install` installs it:
  `sudo -k apt install <absolute path of the .deb>`, so `sudo` asks for the
  password and leaves no cached authentication behind. Each path is
  single-quoted when a shell would split or expand it.
- `{ "kind": "disk_image", "path" }` (macOS) — the absolute path of the
  verified `.dmg`: open it, quit Delta (Finder does not replace an app that
  is open), drag Delta to Applications, then start Delta again.

- **200**:

  ```json
  {
    "newer": {
      "version": "v0.6.0",
      "url": "https://github.com/x7c1/delta/releases/tag/v0.6.0"
    },
    "offer": "update",
    "download": { "state": "ready", "version": "v0.6.0" },
    "installs": true,
    "install": { "state": "installing", "version": "v0.6.0" }
  }
  ```

  or, with nothing to tell:

  ```json
  { "newer": null, "offer": "none", "download": null, "installs": false, "install": null }
  ```

### `POST /api/latest-release/download`

Start downloading this platform's asset of the newer release
[`GET /api/latest-release`](#get-apilatest-release) reports, in the
background, and answer the download's state; the footer follows it by polling
`GET /api/latest-release`. Takes no body. This only downloads and verifies:
installing is [`POST /api/latest-release/install`](#post-apilatest-releaseinstall).

- **What is downloaded.** Exactly the release `GET /api/latest-release`
  announced, by the release workflow's asset names: on Linux x86_64
  `delta-desktop_<version>_amd64.deb`, on macOS aarch64
  `Delta_<version>_aarch64.dmg` (`<version>` without the `v`). Its download URL
  must be under `https://github.com/x7c1/delta/releases/download/` (GitHub's
  redirect from there to its asset host is followed).
- **Verification.** The sha256 is computed while the file streams in and
  compared with the asset's `digest` (`sha256:<hex>`) from GitHub's release
  answer. An asset without one is never downloaded (`update_unsupported`).
  The file is also checked, as it streams in, against the release's
  signature of it: the asset `<asset name>.minisig` of the same release,
  fetched first from under the same prefix. The signature must be made with
  the release key compiled into the app, and its trusted comment must name
  exactly the asset's file name and the release's version. A release without
  that asset is `unavailable` with nothing fetched; a signature that is
  malformed, made with another key or naming another file or version is
  `unavailable` before the asset is fetched; a file it does not verify is
  `unavailable` once fetched. There is no fallback to the digest alone. Why,
  and what the signature does and does not prove, is in the
  [security guide](../security.md#updates).
- **Where it goes.** `updates/` in the data directory. The file is written
  under `<asset name>.part` and renamed to the asset's name only once its
  digest and its signature both match, with the signature kept beside it as
  `<asset name>.minisig`, so a file under that name is always a verified one.
  When a download completes, every other file in `updates/` (other versions,
  partial downloads) is removed. A digest mismatch, a non-2xx answer (for the
  asset or its signature), an interrupted or stalled transfer (no data for
  30 s; connecting may take 15 s) or a write failure deletes the partial file
  and is reported as `failed`.
- **One at a time.** A request while a download runs joins it (no second
  transfer); a request after a failure starts over; a request after the same
  release is ready answers `ready`, and one after it was found `unavailable`
  answers `unavailable`, without downloading again. A partial download is
  never resumed.

- **202 Accepted**: a download is running (just started, or already running),
  with the state `GET /api/latest-release` reports as `download`:

  ```json
  { "state": "downloading", "version": "v0.6.0", "received_bytes": 0, "total_bytes": null }
  ```

- **200**: this release is already downloaded and verified:

  ```json
  { "state": "ready", "version": "v0.6.0" }
  ```

  or it cannot be updated to in the app (`unavailable`, with `error`).

- **409** — refused by the server whatever the browser shows, with nothing
  fetched, `code` naming the case:
  - `update_cli_launcher` — the CLI server launched this server; only the
    desktop app can be replaced.
  - `update_local_build` — this desktop app was built locally (not with
    `DELTA_BUILD_ORIGIN=release`); the release would roll its tree back.
  - `update_unavailable` — the desktop app could not set up its HTTPS client
    (the platform trust store), so it cannot download.
  - `update_no_newer_release` — no newer release is known (not checked yet, up
    to date, the check turned off, or every check so far failed).
  - `update_unsupported` — the newer release has nothing this platform may
    download: no release asset is published for it (Windows, Intel Macs,
    Linux on ARM), the release lacks this platform's asset, the asset's URL
    is outside the prefix above, or it states no `sha256` digest. `error` says
    which. `GET /api/latest-release` offers no Update for such a release, so
    only a request that bypasses the footer meets this.

At startup the server removes the files in `updates/` whose release is not
newer than its own version (read from the asset name), so an update that was
installed and restarted into does not linger; a download of a newer release
is kept. Once the first release check after startup names the newer release,
the server verifies that release's file in `updates/` again against its
`sha256` digest and the signature kept beside it, if an earlier run left one:
a file that passes makes the download `ready` without fetching it again, and
a file that does not (or has no signature beside it, or either is a symlink
or not a regular file) is removed, as is every file of another release. While it checks, the download reports `downloading`, and a request
joins the check; if the check finds no file that passes, that request
continues as a download of the release.

### `POST /api/latest-release/install`

Start installing the verified download of the newer release over the
installed app, in the background, and answer the install's state; the footer
follows it by polling `GET /api/latest-release`. Takes no body: the file and
the version are the ready download's, never anything a request names.
Desktop apps built by the release workflow, on Linux and on macOS, only.

- **How, on Linux.** The server runs, with no shell,

  ```text
  pkexec /usr/lib/delta-desktop/delta-update-helper install --version <tag> --file <path of the ready download>
  ```

  `pkexec` shows the system's password dialog for the polkit action
  `io.github.x7c1.delta.update`, which allows only that helper and asks for
  an administrator's password every time. The helper copies the file
  somewhere only root can change it, checks it against the release's digest
  on GitHub and against the release's signature, which it downloads itself,
  checks it is `delta-desktop` at the requested, newer version, and
  installs it with `apt-get`. The server itself never runs as root. Why it is
  built this way, and what the helper checks, is in the
  [security guide](../security.md#updates).
- **How, on macOS.** The server replaces the running `Delta.app` itself, as
  the user running Delta; nothing runs as root and nothing asks for a
  password. It copies the download into a private directory and checks the
  copy's sha256 again, mounts it read-only and out of Finder's sight
  (`hdiutil attach -nobrowse -readonly -noautoopen`), checks that it holds
  exactly one `Delta.app` with bundle identifier `io.github.x7c1.delta` and
  the requested version, copies that app next to the running one with
  `ditto`, detaches the image, and renames the running bundle aside and the
  copy into its place. Where that is not possible (no bundle, a translocated
  copy, a directory the user may not write to or someone else may, no
  `hdiutil`) it reports `unavailable` without trying (all but the last are
  checked at startup too, so `installs` is `false` there already); see the
  [security guide](../security.md#macos) for why.
- **Outcome on Linux.** `pkexec`'s exit status decides the state
  `GET /api/latest-release` then reports as `install`: `0` → `installed`;
  `30` (the installed app is already the requested version or newer, so the
  helper installed nothing) → `installed` too; `126` (the user dismissed the
  dialog) → `null` again, the download still `ready`, no error shown; `127`
  (not authorized, or no polkit agent), or a missing `pkexec` or helper, or
  one that cannot be started → `unavailable`; `10`–`19` (the helper rejected
  the file itself) → `rejected`, the file removed and the download cleared;
  any other status (the helper's other refusals, each with a status of its
  own, and `apt-get` failures) → `failed`. `rejected` and `failed` carry the
  helper's one-line reason from its stderr.
- **Outcome on macOS.** The bundle replaced → `installed`; the app not in a
  replaceable bundle or `hdiutil` missing → `unavailable`; a download that is
  a symlink, not a regular file or not matching its digest, or an image that
  fails the checks above → `rejected`, the file removed and the download
  cleared; anything else (`hdiutil` or `ditto` failing, a rename failing,
  which puts the running bundle back) → `failed`.
- **One at a time.** A request while an install runs joins it (nothing is
  started twice); a request after `failed` or `unavailable` tries again; a
  request after `rejected` is refused (`update_not_ready`) until the release
  is downloaded again; a request after the same release is installed answers
  `installed`.

- **202 Accepted**: an install is running (just started, or already running):

  ```json
  { "state": "installing", "version": "v0.6.0" }
  ```

- **200**: this release is already installed:

  ```json
  { "state": "installed", "version": "v0.6.0" }
  ```

- **409** — refused, with nothing run, `code` naming the case:
  - `update_cli_launcher`, `update_local_build`, `update_unavailable` — as for
    [`POST /api/latest-release/download`](#post-apilatest-releasedownload).
  - `update_install_unsupported` — the app does not install updates itself on
    this platform (anything but Linux and macOS); `installs` is `false`
    there. On macOS `installs` is also `false` where the app found at
    startup that it cannot replace itself, but an install asked for there
    is not refused: it runs and ends `unavailable`, unless what stopped it
    changed since the app started.
  - `update_no_newer_release` — no newer release is known.
  - `update_not_ready` — no verified download of the newer release is ready:
    none was asked for, it is still running, it failed, or the installer
    rejected it.

### `POST /api/latest-release/restart`

Restart the desktop app into the update it installed. Takes no body. The
server answers, then stops serving; the desktop shell starts a detached
process that waits for the app's process to exit and then starts the app the
install named — on Linux by running `/usr/bin/delta-desktop`, on macOS by
`open`ing `Delta.app` at the path found when the app started, where the update
now is — and exits. On macOS the next launch removes the old bundle, which the
old process ran from until it exited. The tmux server is left running, as when
the window is closed, so every Claude Code session keeps running and the new
process re-adopts them before it serves anything; Codex sessions, which run
inside the app process, end as on any quit and resume on the next send.

- **204 No Content**: the server is stopping for the restart.
- **409** `update_not_installed` — no install has ended `installed`.

## Storage

### `GET /api/storage`

Return where this running Delta keeps its files, for the Settings dialog's
Storage category. Every path is absolute and is the one this process resolved at
startup: the data directory and every file derived from it, plus the worktree
base and the transcript root, which sit outside it on purpose. `version` is the
same string [`GET /api/version`](#get-apiversion) returns; `tmux_socket` is the
socket *name* passed to `tmux -L`, not a path; `session_settings` is the file
for the port this server listens on.

Sizes are read from disk on every request, never cached. Each `bytes` is a file
length as `stat` reports it, not the disk blocks `du` counts. `database.bytes`
sums `delta.db`, `delta.db-wal` and `delta.db-shm`, whichever exist, and leaves
out the snapshots. `snapshots` lists the migration runner's `delta.db.bak-v<N>`
copies beside the database in ascending `<N>`, and is empty when there are none.
`updates` is the `updates/` directory where the desktop app keeps the newer
release it downloaded, with `bytes` summing every file under it.
A file that does not exist counts as zero bytes and is not an error. The
response never carries the hook secret or the auth token. Read-only: nothing
here deletes or moves a file. The snapshots are kept until the user deletes
them with [`DELETE /api/storage/snapshots`](#delete-apistoragesnapshots).

- **200**:

  ```json
  {
    "identifier": "io.github.x7c1.delta",
    "version": "v0.5.0",
    "data_dir": "/home/u/.local/share/io.github.x7c1.delta",
    "database": {
      "path": "/home/u/.local/share/io.github.x7c1.delta/delta.db",
      "bytes": 3250176
    },
    "snapshots": [
      {
        "path": "/home/u/.local/share/io.github.x7c1.delta/delta.db.bak-v3",
        "bytes": 1048576
      }
    ],
    "updates": {
      "path": "/home/u/.local/share/io.github.x7c1.delta/updates",
      "bytes": 9437184
    },
    "hook_state": "/home/u/.local/share/io.github.x7c1.delta/delta-hook-state.json",
    "sessions_dir": "/home/u/.local/share/io.github.x7c1.delta/sessions",
    "session_settings": "/home/u/.local/share/io.github.x7c1.delta/settings/7878.json",
    "tmux_conf": "/home/u/.local/share/io.github.x7c1.delta/tmux.conf",
    "tmux_socket": "io.github.x7c1.delta",
    "worktree_base": "/home/u/.delta/worktrees",
    "transcript_root": "/home/u/.claude/projects"
  }
  ```

### `GET /api/storage/worktrees`

List every directory directly under the worktree base, sorted by name, with
what Delta and git know of each:

- `path` — spelled under the configured worktree base, as Delta spells the
  worktrees it creates there.
- `in_use` — a session Delta still lists works in it: it is some session's
  working directory or requested directory, or some message's working
  directory — the check
  [`DELETE /api/sessions/{id}`](sessions.md#delete-apisessionsid) uses to keep a
  worktree another session works in. Such a worktree is cleaned up by removing
  its session, not from here.
- `repo_root` — the repository's main working tree as git reports it, or `null`
  when git no longer knows the directory as a worktree (its repository pruned
  it or is gone, or it was never one).
- `dirty` — whether `git status --porcelain` lists anything (modified, staged or
  untracked files), or `null` when git does not know the directory.
- `branch` — the branch checked out in it, or `null` when git does not know the
  directory or its `HEAD` is detached:
  - `name` — the branch's short name.
  - `created_for_session` — it is the `delta-<id>` branch Delta cut for session
    `<id>`, which Delta still lists and which works in this directory: the only
    kind of branch removing a session, or
    [erasing everything](#post-apistorageerase), ever deletes. Any other branch
    — one a session was started on, or one whose session is already removed —
    is never deleted.
  - `merged` — whether it is merged as `git branch -d` judges it (an ancestor of
    its upstream, or of `HEAD` when it has none), so removing its session would
    delete it. Given only when `created_for_session` is `true` and the worktree
    is clean, `null` otherwise.
- `launch_branch` — the `delta-<id>` branch Delta cut for the session that
  created the directory, when that session, still listed, has since checked out
  another branch there (so it is not `branch`) and the branch still exists;
  `null` otherwise. Removing the session settles it as it would `branch`, so it
  has the same fields, with `created_for_session` always `true`.
- `modified_at` — when the directory was last modified (ISO-8601 UTC, second
  resolution), from its own metadata: it moves when an entry directly in it is
  added, removed or renamed, not when a file deeper down is edited, so it dates
  the worktree only roughly. `null` when the metadata cannot be read (the
  directory is still listed).

The directories nothing works in are the leftovers: worktrees kept because they
held work when their session was removed, or left by versions that did not
clean up. A worktree base that does not exist yet lists nothing.

- **200**:

  ```json
  {
    "worktrees": [
      {
        "path": "/home/u/.delta/worktrees/x7c1-delta-0198c0df-…",
        "in_use": false,
        "repo_root": "/home/u/src/delta",
        "dirty": true,
        "branch": {
          "name": "delta-0198c0df-…",
          "created_for_session": false,
          "merged": null
        },
        "launch_branch": null,
        "modified_at": "2026-09-01T09:00:00Z"
      },
      {
        "path": "/home/u/.delta/worktrees/x7c1-delta-0198c0e0-…",
        "in_use": true,
        "repo_root": "/home/u/src/delta",
        "dirty": false,
        "branch": {
          "name": "delta-0198c0e0-…",
          "created_for_session": true,
          "merged": false
        },
        "launch_branch": null,
        "modified_at": "2026-10-15T09:00:00Z"
      }
    ]
  }
  ```

- **500** — the directory, the store or `git` could not be read.

### `GET /api/storage/delta-clones`

List every clone under Delta's home (`<home>/repos/<owner>/<repo>`, `DELTA_HOME`
defaulting to `~/.delta`), sorted by path, with whether
[`DELETE /api/storage/delta-clones`](#delete-apistoragedelta-clones) can remove
it now and what [erasing everything](#post-apistorageerase) would do to it. The
browser shows the list in the Storage category, where a clone is removed one at
a time, and the erase's part of it in the Erase everything preview. Git is
asked about each clone; nothing is changed but the worktree entries `git
worktree prune` drops. The sizes come separately, from
[`GET /api/storage/delta-clones/sizes`](#get-apistoragedelta-clonessizes), so a
large clone does not hold the list back.

Only Delta's own clones are listed. An `<owner>` or `<repo>` entry that is a
symlink out of `repos/` leads to a clone of the user's, not Delta's, and is not
listed; neither is a clone under a registered clone root or anywhere else.
Removing a session never removes its clone (see
[`DELETE /api/sessions/{id}`](sessions.md#delete-apisessionsid)), so a clone
stays here until the user removes it.

- `path` — the clone's path with symlinks resolved: what the removal names it
  by.
- `repository` — `<owner>/<repo>`, as its directories under `repos/` name it.
- `removal_blocked_reason` — `null` when the clone can be removed now.
  Otherwise why it cannot, the first of these that holds:

  | `removal_blocked_reason` | Check |
  |---|---|
  | `in_use_by_another_session` | a listed session (open or closed, since a closed one can be resumed) has it as its `repo_root` or `cwd`, or a `preparing` session waits for Delta's clone of its repository (its `owner/repo` compared ignoring case) |
  | `worktree_left` | `git worktree list` names a worktree besides the clone itself (after `git worktree prune`) |
  | `dirty` | `git status --porcelain` (untracked files included) is not empty |
  | `unpushed_commits` | `git rev-list --branches --not --remotes` is not empty |
  | `stash` | `git stash list` is not empty |
  | `failed` | checking failed: the session list could not be read, or git could not be asked |

  A pull request that was squash-merged, with its remote branch deleted, leaves
  a local branch that reads as commits on no remote, so such a clone cannot be
  removed until that branch is deleted.
- `removal_blocked_detail` — the error, for `removal_blocked_reason:
  "failed"`; `null` otherwise.
- `sessions` — the sessions that use the clone: those with it as their
  `repo_root` or `cwd`, most recently active first, then those that only wait
  for it, most recently active first too. Exactly the ones the
  `in_use_by_another_session` check above finds, so the list is non-empty
  exactly when `removal_blocked_reason` is `in_use_by_another_session`, and
  empty otherwise (a failed check included). A session that has the clone as
  its `repo_root` or `cwd` and also waits for it is listed once. Each carries:
  - `id` — the session's id.
  - `title` and `branch_at_launch` — as
    [`GET /api/sessions`](sessions.md#get-apisessions) carries them; with `id`,
    what the browser names the session by, as the session list does (its
    branch, else its title, else the start of its id). Either may be `null`.
  - `state` — `waiting` for a `preparing` session waiting for the clone (or
    for its launch in the clone just made); otherwise `open` for a session
    with a live pane or a launch in flight, and `closed` for one without,
    which still keeps the clone since it can be resumed there.

  The Storage row names the first few and says how many more there are.
- `has_ignored_files` — whether the clone holds files git ignores (`git
  ls-files --others --ignored --exclude-standard --directory` lists anything):
  build output, dependencies, local settings. None of the checks above counts
  them, and removing the clone deletes them, so the confirmation says so.
  `false` when git could not be asked.
- `erase_kept_reason` — `null` when erasing would remove the clone. Otherwise
  why it would stay, in the words the erase's own response gives a kept
  clone's `reason` (see [below](#post-apistorageerase)): `worktree_left`,
  `dirty`, `unpushed_commits`, `stash`, or `failed` when git could not be
  asked. The erase removes every session, and the clean worktrees under the
  worktree base (the sessions' and the leftovers'), before it asks about the
  clones, so sessions do not count here and those worktrees are left out of the
  count: `worktree_left` names a clone that a worktree the erase keeps (a dirty
  one, or one outside the worktree base) is still made from.
- `erase_detail` — the error, for `erase_kept_reason: "failed"`; `null`
  otherwise.

Without a home, or with no clone in it, the list is empty.

- **200**:

  ```json
  {
    "clones": [
      {
        "path": "/home/u/.delta/repos/x7c1/delta",
        "repository": "x7c1/delta",
        "removal_blocked_reason": "in_use_by_another_session",
        "removal_blocked_detail": null,
        "sessions": [
          {
            "id": "0198c0df-6b1e-7c2a-9f3d-2a1b4c5d6e7f",
            "title": "Fix the login redirect",
            "branch_at_launch": "delta-0198c0df",
            "state": "closed"
          }
        ],
        "has_ignored_files": true,
        "erase_kept_reason": null,
        "erase_detail": null
      },
      {
        "path": "/home/u/.delta/repos/x7c1/frieze",
        "repository": "x7c1/frieze",
        "removal_blocked_reason": "unpushed_commits",
        "removal_blocked_detail": null,
        "sessions": [],
        "has_ignored_files": false,
        "erase_kept_reason": "unpushed_commits",
        "erase_detail": null
      }
    ]
  }
  ```

### `GET /api/storage/delta-clones/sizes`

The size on disk of every clone
[`GET /api/storage/delta-clones`](#get-apistoragedelta-clones) lists, sorted by
path: the bytes of every regular file in it, ignored files and `.git`
included. Symlinks are not followed, so a link pointing out of the clone adds
nothing. Separate from the list because it walks every file, which takes a
while for a large clone. Changes nothing.

- `path` — the clone's path, as the list gives it.
- `bytes` — the size, or `null` when it could not be read.
- `error` — why the size could not be read; `null` otherwise.

- **200**:

  ```json
  {
    "sizes": [
      { "path": "/home/u/.delta/repos/x7c1/delta", "bytes": 48213504, "error": null }
    ]
  }
  ```

### `DELETE /api/storage/delta-clones`

Remove one of Delta's clones, once the user has confirmed it in the Storage
category.

```json
{ "path": "/home/u/.delta/repos/x7c1/delta" }
```

`path` must be one of the paths
[`GET /api/storage/delta-clones`](#get-apistoragedelta-clones) lists, spelled
exactly as listed. Anything else — a clone of the user's, a path outside
`<home>/repos/`, one reached through a symlink or spelled with `..`, one that
does not exist — is refused and nothing is touched.

Every condition behind `removal_blocked_reason` is checked again right before
the removal, so a session started on the clone, or work made in it, while the
confirmation was open keeps it, and the answer says why. A clone nothing keeps
is removed recursively — files git ignores with it, and anything outside Delta
that refers to its path breaks — then its `projects` entry in
`~/.claude.json` is removed (a failure there is reported in
`trust_entry_kept` and does not undo the removal), and an `<home>/repos/<owner>`
directory left empty is removed too. Picking the same repository again later
clones it again.

- **200** — the clone is gone, or stays:

  ```json
  { "removed": false, "kept_reason": "in_use_by_another_session", "detail": null, "trust_entry_kept": null }
  ```

  - `removed` — whether the clone is gone.
  - `kept_reason` — why it stays, one of the `removal_blocked_reason` values;
    `null` when removed.
  - `detail` — the error, for `kept_reason: "failed"` (the removal itself
    failing included); `null` otherwise.
  - `trust_entry_kept` — for a removed clone, why its trust entry could not be
    forgotten; `null` when it was, and when the clone stays.
- **409** — the path is not one of Delta's clones as the list finds them
  (`code: "not_a_delta_clone"`); nothing was touched.

### `DELETE /api/storage/worktrees`

Remove one directory under the worktree base that no listed session works in.

```json
{ "path": "/home/u/.delta/worktrees/x7c1-delta-0198c0df-…", "force": false }
```

`path` is spelled as [`GET /api/storage/worktrees`](#get-apistorageworktrees)
lists it. `force` (optional, default `false`) is the user's confirmation that
what is in the directory may be lost. A clean worktree is removed with
`git worktree remove` without `--force`, so git's own check still guards any
work that appeared since it was listed. With `force`, a worktree with changes is
removed with `git worktree remove --force`, and a directory git no longer knows
is deleted as a plain directory tree. The worktree's branch is never touched.
After the removal `git worktree prune` runs in the repository (when git named
one), and the `projects` entry Delta seeded for the path in `~/.claude.json` is
removed; a failure there is logged and does not fail the request.

- **204 No Content** — the directory is gone.
- **409** — refused, with nothing touched: the path is not a directory directly
  under the worktree base (`code: "worktree_outside_base"`); a listed session
  still works in it (`code: "worktree_in_use"`); or, without `force`, it has
  uncommitted or untracked changes (`code: "worktree_dirty"`) or git no longer
  knows it as a worktree (`code: "worktree_not_registered"`).
- **500** — `git` or the filesystem failed.

### `DELETE /api/storage/snapshots`

Delete one migration snapshot.

```json
{ "path": "/home/u/.local/share/io.github.x7c1.delta/delta.db.bak-v3" }
```

`path` must be one of the `snapshots` [`GET /api/storage`](#get-apistorage) lists
right now, spelled exactly as listed; any other path — the database itself, a
file beside it, a path that leaves the data directory — is refused and nothing
is deleted.

- **204 No Content** — the snapshot is gone.
- **404** — the path is not a listed snapshot.
- **500** — the file could not be deleted.

### `POST /api/storage/erase`

Erase everything this Delta created on the machine that holds no work, then
stop the server. Takes no body. The rule is the one removing a single session
follows, applied to everything: **Delta never destroys the user's work — it
removes what it created, and only when that holds no work.** There is no
`force`; a worktree kept here is removed, if the user wants that, one at a time
with [`DELETE /api/storage/worktrees`](#delete-apistorageworktrees) or with git.

In order:

1. Every session that is open or still starting is closed, as
   [`POST /api/sessions/{id}/close`](sessions.md#post-apisessionsidclose) closes
   one: a launch in progress is cancelled, a terminal-less agent's process
   stopped. Nothing is refused for being open.
2. Delta's tmux server is killed (`tmux -L <socket> kill-server`, where no
   server running is not an error) and the socket file tmux leaves behind,
   `${TMUX_TMPDIR:-/tmp}/tmux-<uid>/<socket>`, is deleted — before any worktree
   is touched, so no agent process still holds one.
3. Every session is removed as
   [`DELETE /api/sessions/{id}`](sessions.md#delete-apisessionsid) removes one: a
   clean worktree Delta created goes, one with uncommitted or untracked changes
   is kept; a `delta-<id>` branch is deleted when merged, and an unmerged one,
   or a branch Delta did not create, is kept; the clones the sessions worked
   from are left for the next step. Sessions that shared a worktree are settled
   once all of them are removed, as
   [the bulk removal](sessions.md#post-apisessionsprune) settles them, so the
   first one's merged branch goes too.
4. Every directory left under the worktree base is removed as
   [`DELETE /api/storage/worktrees`](#delete-apistorageworktrees) removes one
   without `force`: a clean worktree git knows goes, a dirty one or one git does
   not know is kept. Their branches are never touched.
   Then every clone under Delta's home (`<home>/repos/<owner>/<repo>`) is
   removed when it holds no work, under the checks
   [`DELETE /api/storage/delta-clones`](#delete-apistoragedelta-clones) makes,
   with its trust entry and an owner directory it empties; one holding work is
   kept. Asked only now, a clone whose worktrees this step removed goes too.
   This is the one removal besides the Storage clone removal that takes a
   clone, since the erase is meant to remove everything Delta made: anything
   outside Delta that refers to a removed clone's path breaks, which the
   preview says before the erase is confirmed.
   The worktree base is then removed when it is empty, and so is Delta's home
   (`DELTA_HOME`, default `~/.delta`), with its emptied `repos/`, when it is
   empty and the base is the default `<home>/worktrees`. A home still holding a
   kept clone stays.
5. The `~/.claude.json` trust entry goes with each removed worktree; the file
   itself is Claude Code's and is never deleted.
6. In the data directory, `settings/`, `tmux.conf`, `updates/`, the migration
   snapshots and any `sessions/` an older version left are deleted.
7. The response is sent, and the server stops serving (the `/ws` stream closes).
8. Once the store is closed, `delta.db`, `delta.db-wal`, `delta.db-shm`, the hook
   state file and the data directory itself are deleted — the directory only
   when nothing else is left in it. `delta-server` then exits `0`. The desktop
   app instead shows what was kept in a dialog and exits `0` when it is
   dismissed, removing its own files under its identifier as it quits (see
   [the install guide](../install/README.md#removing-everything)).

- **200**:

  ```json
  {
    "removed": {
      "sessions": 12,
      "worktrees": ["/home/u/.delta/worktrees/x7c1-delta-0198c0df-…"],
      "branches": ["delta-0198c0df-…"],
      "clones": ["/home/u/.delta/repos/x7c1/delta"],
      "data_dir": "/home/u/.local/share/io.github.x7c1.delta"
    },
    "kept": [
      {
        "session_id": "0198c0e0-…",
        "kind": "worktree",
        "target": "/home/u/.delta/worktrees/x7c1-delta-0198c0e0-…",
        "reason": "dirty",
        "detail": null
      },
      {
        "session_id": null,
        "kind": "worktree",
        "target": "/home/u/.delta/worktrees/stray",
        "reason": "not_registered",
        "detail": null
      }
    ]
  }
  ```

  `removed.worktrees` lists the removed sessions' worktrees, then the leftovers;
  `removed.clones` lists Delta's removed clones;
  `removed.data_dir` is the data directory step 8 empties after this response.
  `kept` is shaped as the bulk session removal's
  ([sessions.md](sessions.md#post-apisessionsprune)): the items a removed session
  kept carry its `session_id`, a leftover under the worktree base or a clone
  kept in step 4 carries `null`, and `reason` may also be `not_registered`
  (git does not know the directory as a worktree). A failure on one item never
  fails the erase: it is logged, and the item is kept with `reason: "failed"`.

  A kept clone's `reason` is one of these, which are not the same set as the
  list's [`erase_kept_reason`](#get-apistoragedelta-clones) values:

  - the `erase_kept_reason` values — `worktree_left`, `dirty`,
    `unpushed_commits`, `stash`, `failed`;
  - `in_use_by_another_session` — a session that still uses the clone is
    left behind, because removing it in step 3 failed (its own item is kept
    with `reason: "failed"`). The list's `erase_kept_reason` never gives this
    reason: it assumes every session is removed first.
- **409** — an erase is already running, or has run and the server is stopping
  (`code: "erase_in_progress"`); nothing is done twice.
- **500** — the sessions or the worktree base could not be listed; nothing
  after that step ran, and another erase may be tried.
