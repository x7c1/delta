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
 * Send target that spawns a brand-new session. The first message lands on the
 * new session's main thread; there is no `thread_id` yet. `locator_quote` is
 * ignored by the server for this target, so it is intentionally not modelled.
 */
export interface SendToNewSession {
  new_session: true;
  text: string;
  /**
   * The working directory the fresh session should start in — with a
   * `worktree`, the repository the worktree branches off. Required in this
   * form: the server refuses a new-session send with neither it nor a
   * `repository` (`400`), and the page does not start sessions from a
   * `repository` yet. Optional on the generated wire shape only because the
   * other forms leave it out.
   */
  workdir: string;
  /**
   * The ids of registered launch options to apply to the fresh session's
   * `claude` launch, in selection order. Honored only for a new-session send;
   * when omitted (or empty) the session starts with no extra launch flags.
   */
  launch_option_ids?: number[];
  /**
   * An opt-in request to start the fresh session inside a git worktree of the
   * selected `workdir`. Only valid when `workdir` is a git repository; when
   * omitted the session starts directly in the selected directory (the
   * unchanged behavior).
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
