import type { SessionId } from '@delta/model';
import type {
  CreateSendRequest,
  LaunchTrustRequest,
  LaunchTrustResponse,
  PermissionDecision,
  PermissionDecisionRequest,
  QuestionAnswerRequest,
  QuestionCancelRequest,
  SendRequest,
  SendResponse,
} from '@delta/wire-gen';
import { SessionEndpoints } from './session-endpoints';

/**
 * Sends into a session and the turn they start: queueing, cancelling and
 * releasing sends, stopping a turn, and answering what a turn asks.
 *
 * One link of the chain that ends in `ApiClient` (see `ApiTransport`).
 */
export class SendEndpoints extends SessionEndpoints {
  /**
   * `POST /api/sends` — enqueue a send against an existing thread or spawn a new
   * session. The body is the discriminated {@link SendRequest} target; a branch
   * send sets `semantic_parent_uuid` on a {@link SendToThread} target.
   */
  createSend(body: SendRequest): Promise<SendResponse> {
    // The discriminated SendRequest narrows the flat wire shape; this
    // annotation keeps the narrowing assignable to the generated contract.
    const wireBody: CreateSendRequest = body;
    return this.request<SendResponse>('/api/sends', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(wireBody),
    });
  }

  /**
   * `POST /api/launch-trust` — whether a new worktree session needs the user's
   * confirmation before Claude Code's trust is pre-accepted for its worktree
   * (the repository is not trusted yet, or the branch changes agent
   * configuration), with the diff to show. Creates nothing; a remote start
   * point is fetched first, so this can take as long as a `git fetch`.
   */
  checkLaunchTrust(body: LaunchTrustRequest): Promise<LaunchTrustResponse> {
    return this.request<LaunchTrustResponse>('/api/launch-trust', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /**
   * `POST /api/sends/{id}/cancel` — cancel a `queued` or `dispatched` send
   * (204). The row flips to `cancelled` and drops out of the open-send list;
   * a dispatched send the turn machine is awaiting is discarded with an
   * `Escape` injection into the pane. A `409` (`send_not_cancellable`) fires
   * only when the send never existed, is already terminal (matched or
   * cancelled), or its echo already arrived (the in-flight turn owns it) —
   * surfaced as {@link ApiError} for the caller to show before the pending
   * strip reconciles from a refetch.
   */
  cancelSend(sendId: number): Promise<void> {
    return this.requestNoContent(`/api/sends/${sendId}/cancel`, {
      method: 'POST',
    });
  }

  /**
   * `POST /api/sends/{id}/release` — release a *held* send into the
   * normal queued flow (204). A held send (its `held_at` is non-null)
   * was recovered from a `dispatched` state — either at the server's boot,
   * from a dead process, or by the echo deadline parking it — and never
   * auto-dispatches; this is the explicit Send action on such a row. The
   * server first ensures the owning session is open — resuming it when it is
   * closed, the normal state right after a restart — so a release never strands the
   * send in a session nothing reopens. On success the marker clears and the
   * send dispatches through the normal queued path: immediately when the
   * session was already open and idle, or once the just-resumed session
   * settles (a `send_dispatched` event follows either way); mid-turn it
   * waits for the turn end. A `409` (`send_not_releasable`) fires when the
   * send never existed, was never held, is already released, or has
   * since been cancelled; a failed resume surfaces its own error (e.g.
   * `409` `resume_unavailable`) with the marker untouched, so the release
   * can be retried — each surfaced as {@link ApiError} for the caller to
   * show before the send-activity strip reconciles from a refetch.
   */
  releaseSend(sendId: number): Promise<void> {
    return this.requestNoContent(`/api/sends/${sendId}/release`, {
      method: 'POST',
    });
  }

  /**
   * `POST /api/sessions/{id}/stop-turn` — stop a Claude session's in-flight
   * turn (204): the server presses Escape in the session's pane, like the user
   * would in the terminal, and ends the turn without waiting for an interrupt
   * marker — Claude Code leaves none (and fires no `Stop` hook) when the prompt
   * was cancelled before any reply streamed, so later sends would otherwise
   * wait `queued` behind it forever. On success the server broadcasts
   * `turn_interrupted`, then `send_dispatched` when a queued send went out. A
   * `409` (`turn_not_stoppable`) fires when the session has no in-flight turn
   * of a live pane (idle, still awaiting a dispatched send's echo, closed, or
   * terminal-less), surfaced as {@link ApiError}.
   */
  stopTurn(sessionId: SessionId): Promise<void> {
    return this.requestNoContent(
      `/api/sessions/${encodeURIComponent(sessionId)}/stop-turn`,
      { method: 'POST' },
    );
  }

  /**
   * `POST /api/permissions/{id}/decision` — answer a pending tool-permission
   * request (204). The decision wakes the blocked `PermissionRequest` hook,
   * so the tool proceeds (or is denied) without touching the TUI prompt. A
   * `409` with code `permission_not_pending` means no browser decision can
   * reach the request anymore, surfaced as {@link ApiError}.
   *
   * `'allow_for_session'` is **not** accepted by every provider: only one whose
   * `ProviderCapabilities.has_allow_for_session` is `true`. Sending it to any
   * other is a `400` with code `permission_decision_unsupported` — nothing is
   * mutated and the request stays answerable with `'allow'` or `'deny'`, so a
   * caller offering that choice gates it on the capability and treats the `400`
   * as "retire that option", not as a dead request.
   */
  decidePermission(
    requestId: number,
    decision: PermissionDecision,
  ): Promise<void> {
    const body: PermissionDecisionRequest = { decision };
    return this.requestNoContent(
      `/api/permissions/${requestId}/decision`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
  }

  /**
   * `POST /api/sessions/{id}/questions/{requestId}/answer` — answer a pending
   * `AskUserQuestion` (204). The server turns the per-question selected option
   * indices into the exact TUI keystrokes and injects them into the session's
   * pane; the card then clears when the resulting `tool_result` resolves the
   * question's request row. A `409` (`question_not_pending`) means the question
   * can no longer be answered from the UI, and a `400` that the selection was
   * malformed — both surface as {@link ApiError}, and the card keeps its
   * answer-in-the-terminal fallback. `selections[q]` lists the chosen 0-based
   * option indices for question `q`.
   */
  answerQuestion(
    sessionId: SessionId,
    requestId: number,
    selections: number[][],
  ): Promise<void> {
    const body: QuestionAnswerRequest = { selections };
    return this.requestNoContent(
      `/api/sessions/${sessionId}/questions/${requestId}/answer`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
  }

  /**
   * `POST /api/sessions/{id}/questions/cancel` — cancel a pending
   * `AskUserQuestion` (204). The sibling of {@link answerQuestion}: the server
   * injects a single `Escape` into the session's pane, which cancels the whole
   * call; the card then clears when the resulting `is_error` `tool_result`
   * resolves the question's request row. A `409` (`question_not_pending`) means
   * the question can no longer be cancelled from the UI — surfaced as
   * {@link ApiError}, and the card keeps its cancel-in-the-terminal fallback.
   * Cancel carries no selection, so `requestId` rides in the body.
   */
  cancelQuestion(sessionId: SessionId, requestId: number): Promise<void> {
    const body: QuestionCancelRequest = { request_id: requestId };
    return this.requestNoContent(
      `/api/sessions/${sessionId}/questions/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
  }
}
