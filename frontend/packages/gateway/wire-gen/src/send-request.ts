// A discriminated narrowing of the generated `CreateSendRequest` wire type.
//
// The wire shape (generated/CreateSendRequest.ts) is a single struct whose
// `thread_id` / `new_session` fields are mutually exclusive — a constraint the
// server enforces at runtime (400 on conflict) but a flat struct cannot
// express. These narrowings encode the two valid forms so callers cannot
// construct a conflicting body. `SendRequestIsWireCompatible` (below) makes the
// compiler reject any narrowing that drifts from the generated wire shape.

import type { AgentProvider } from './generated/AgentProvider';
import type { CreateSendRequest } from './generated/CreateSendRequest';
import type { RepositoryRef } from './generated/RepositoryRef';
import type { WorktreeSpec } from './generated/WorktreeSpec';

/**
 * Send target addressing an existing session via one of its threads. A branch
 * send additionally sets `semantic_parent_uuid` (and still requires `thread_id`).
 */
export interface SendToThread {
  thread_id: number;
  text: string;
  locator_quote?: string;
  semantic_parent_uuid?: string;
}

/**
 * The fields every new-session send shares, whichever place it starts in (see
 * {@link SendToNewSession}). The first message lands on the new session's main
 * thread; there is no `thread_id` yet. `locator_quote` is ignored by the server
 * for this target, so it is intentionally not modelled.
 */
interface SendToNewSessionFields {
  new_session: true;
  text: string;
  /**
   * The ids of registered launch options to apply to the fresh session's
   * `claude` launch, in selection order. Honored only for a new-session send;
   * when omitted (or empty) the session starts with no extra launch flags.
   */
  launch_option_ids?: number[];
  /**
   * An opt-in request to start the fresh session inside a git worktree — of
   * the selected `workdir`, or of Delta's clone of the `repository`. With a
   * `workdir`, only valid when it is a git repository; when omitted the session
   * starts directly in the selected directory (the unchanged behavior). With a
   * `repository`, omitting it asks for a worktree off the clone's default
   * branch.
   */
  worktree?: WorktreeSpec;
  /**
   * Which AI-agent backend the fresh session launches on. Honored only for a
   * new-session send; when omitted the server defaults to Claude, reproducing
   * the historical behavior. The composer omits it for the Claude default and
   * sends it only for a non-default provider.
   */
  provider?: AgentProvider;
  /**
   * The GitHub pull request the fresh session is being opened from — the number
   * picked on the new-session screen's PR tab. Honored only for a new-session
   * send; when omitted the session records no PR origin. The server stores it
   * as a spawn-time snapshot and rejects a non-positive number with a 400.
   */
  pull_request_number?: number;
}

/** A new session started in a directory the user chose. */
export interface SendToNewSessionInWorkdir extends SendToNewSessionFields {
  /**
   * The working directory the fresh session should start in — with a
   * `worktree`, the repository the worktree branches off. Optional on the
   * generated wire shape only because the other forms leave it out.
   */
  workdir: string;
  repository?: never;
}

/**
 * A new session started in a GitHub repository: it works in a worktree of
 * Delta's own clone of it, which Delta makes first when it is not there (the
 * session is `preparing` meanwhile).
 */
export interface SendToNewSessionInRepository extends SendToNewSessionFields {
  repository: RepositoryRef;
  workdir?: never;
  /**
   * The user confirmed trusting the repository, after `POST /api/launch-trust`
   * reported it untrusted. Without it the server refuses to start a Claude
   * session in a repository Claude Code does not trust yet
   * (`repository_needs_trust`).
   */
  repository_trust_confirmed?: boolean;
}

/**
 * Send target that spawns a brand-new session, in exactly one of a `workdir`
 * and a `repository`: the server refuses a new-session send with both or
 * neither (`400`), which the two forms make impossible to build.
 */
export type SendToNewSession =
  | SendToNewSessionInWorkdir
  | SendToNewSessionInRepository;

/** Request body for `POST /api/sends` — a discriminated send target. */
export type SendRequest = SendToThread | SendToNewSession;

/**
 * The provider the server assumes when a new-session send omits `provider`
 * (see {@link SendToNewSession.provider}): the backend's serde default on
 * `CreateSendRequest`. A caller that wants a send on this provider to stay
 * byte-for-byte identical to a historical (pre-provider) send compares
 * against this constant and omits the field on a match. This is a fixed wire
 * contract, not a UI preference — the app-level default provider lives in
 * the web app and is free to drift from it.
 */
export const PROVIDER_WIRE_DEFAULT: AgentProvider = 'claude';

/**
 * Compile-time guard: every {@link SendRequest} form must stay assignable to
 * the generated wire shape. If the Rust contract changes (`make gen`), this
 * conditional type becomes `never` and the exported assertion below fails to
 * typecheck.
 */
export type SendRequestIsWireCompatible =
  SendRequest extends CreateSendRequest ? true : never;

// Referencing the guard in an exported value position forces the compiler to
// evaluate it even under `isolatedModules`.
export const SEND_REQUEST_IS_WIRE_COMPATIBLE: SendRequestIsWireCompatible =
  true;
