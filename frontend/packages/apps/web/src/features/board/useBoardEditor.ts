import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApplySessionBoardOpsMutation } from '@delta/api-client';
import type { SessionId } from '@delta/model';
import type { Board, BoardOp } from '@delta/wire-gen';
import { useApiClient } from '../../data/apiContext';
import { mintNodeId, type BoardDraft } from './draft';
import { notePersonRevision } from './personRevisions';

/** The text of a node open in an input: its label or its note. */
export interface NodeEdit {
  kind: 'label' | 'note';
  /** The node's id. */
  id: string;
}

/**
 * The person's editing of the board the pane shows: the node selected, the
 * input open, the node being added, and why the last change was refused.
 */
export interface BoardEditor {
  /** The selected node's id, or `null`. */
  selected: string | null;
  /** The input open on a node, or `null`. */
  editing: NodeEdit | null;
  /** The node being added, until the board holds it; or `null`. */
  draft: BoardDraft | null;
  /** Why the last change was refused, until the next one; or `null`. */
  error: string | null;
  /** Select the node `id`, or clear the selection with `null`. */
  select: (id: string | null) => void;
  /** Select the node `edit` names and open the input for its text. */
  startEdit: (edit: NodeEdit) => void;
  /**
   * Close the open input: confirm `value`, or cancel with `null`. A name
   * that is empty or unchanged changes nothing (and drops a draft); an empty
   * note clears the note.
   */
  finishEdit: (value: string | null) => void;
  /**
   * Start adding a node, joined by an edge from the node `from` or, with
   * `null`, unconnected: a draft with its name input open.
   */
  addNode: (from: string | null) => void;
  /** Remove the node `id` and its edges. */
  removeNode: (id: string) => void;
  /** Hide the refusal message. */
  dismissError: () => void;
}

interface EditorState {
  /** The board the state belongs to; any other board starts afresh. */
  key: string;
  selected: string | null;
  editing: NodeEdit | null;
  draft: BoardDraft | null;
  error: string | null;
}

function initialState(key: string): EditorState {
  return { key, selected: null, editing: null, draft: null, error: null };
}

/**
 * The editing of the board at `path` in `sessionId`, whose newest version is
 * `board` (`undefined` while none is read). Every confirmed edit posts one
 * batch through the API client's mutation, which puts the written board into
 * the cache; the revision it is answered with is remembered as a person's
 * (see `personRevisions`), so the pane does not mark it. A refused batch
 * leaves the board as the server has it, refetches it in case it changed
 * meanwhile, and says why in `error`.
 *
 * A draft is drawn on the board but not written until its name is confirmed;
 * it lasts until the board holds its node, or until the batch adding it is
 * refused. State that names a node the board no longer has (the agent
 * removed it) is dropped.
 */
export function useBoardEditor(
  sessionId: SessionId,
  path: string | null,
  board: Board | undefined,
  refetch: () => void,
): BoardEditor {
  const client = useApiClient();
  const { mutateAsync } = useApplySessionBoardOpsMutation(client, sessionId);
  const key = `${sessionId}\u0000${path ?? ''}`;
  const [stored, setStored] = useState<EditorState>(() => initialState(key));
  const state = stored.key === key ? stored : initialState(key);

  // Read by the actions, which stay the same across renders.
  const latest = useRef({ state, board, path, key, refetch });
  latest.current = { state, board, path, key, refetch };

  const update = useCallback((change: (current: EditorState) => EditorState) => {
    setStored((current) =>
      change(current.key === latest.current.key ? current : initialState(latest.current.key)),
    );
  }, []);

  const has = (id: string | null) =>
    id !== null &&
    ((board?.nodes.some((node) => node.id === id) ?? false) || state.draft?.node.id === id);
  const draftWritten =
    state.draft !== null && (board?.nodes.some((node) => node.id === state.draft?.node.id) ?? false);

  // A written draft is the board's node now, and a selection or input on a
  // node the board no longer has is dropped.
  const stale =
    draftWritten ||
    (state.selected !== null && !has(state.selected)) ||
    (state.editing !== null && !has(state.editing.id));
  useEffect(() => {
    if (!stale) {
      return;
    }
    update((current) => {
      const nodes = new Set(latest.current.board?.nodes.map((node) => node.id));
      const draft =
        current.draft !== null && !nodes.has(current.draft.node.id) ? current.draft : null;
      const kept = (id: string | null) =>
        id !== null && (nodes.has(id) || draft?.node.id === id) ? id : null;
      const editing = current.editing !== null && kept(current.editing.id) !== null ? current.editing : null;
      return { ...current, draft, selected: kept(current.selected), editing };
    });
  }, [stale, update]);

  const actions = useMemo(() => {
    const post = (ops: BoardOp[], onRefused?: () => void) => {
      const target = latest.current.path;
      if (target === null) {
        return;
      }
      update((current) => ({ ...current, error: null }));
      mutateAsync({ path: target, ops }).then(
        ({ revision }) => notePersonRevision(sessionId, target, revision),
        (error: unknown) => {
          console.warn('could not change the board', target, error);
          const message = error instanceof Error ? error.message : String(error);
          onRefused?.();
          update((current) => ({ ...current, error: `Could not change the board: ${message}` }));
          latest.current.refetch();
        },
      );
    };
    const nodeOf = (id: string) => latest.current.board?.nodes.find((node) => node.id === id);

    return {
      select: (id: string | null) =>
        update((current) => (current.selected === id ? current : { ...current, selected: id })),
      startEdit: (edit: NodeEdit) =>
        update((current) => ({ ...current, selected: edit.id, editing: edit })),
      finishEdit: (value: string | null) => {
        const { editing, draft } = latest.current.state;
        if (editing === null) {
          return;
        }
        update((current) => ({ ...current, editing: null }));
        const text = value?.trim() ?? '';
        if (draft !== null && editing.id === draft.node.id) {
          if (text === '' || draft.posting) {
            if (!draft.posting) {
              update((current) => ({ ...current, draft: null, selected: draft.from }));
            }
            return;
          }
          const id = draft.node.id;
          update((current) => ({
            ...current,
            draft: { ...draft, node: { ...draft.node, label: text }, posting: true },
          }));
          const ops: BoardOp[] = [{ op: 'add-node', id, label: text }];
          if (draft.from !== null && nodeOf(draft.from) !== undefined) {
            ops.push({ op: 'add-edge', from: draft.from, to: id });
          }
          post(ops, () =>
            update((current) => ({
              ...current,
              draft: current.draft?.node.id === id ? null : current.draft,
              selected: current.selected === id ? null : current.selected,
            })),
          );
          return;
        }
        const node = nodeOf(editing.id);
        if (node === undefined || value === null) {
          return;
        }
        if (editing.kind === 'label') {
          if (text !== '' && text !== node.label) {
            post([{ op: 'set-node', id: node.id, label: text }]);
          }
          return;
        }
        const note = text === '' ? null : text;
        if (note !== node.note) {
          post([{ op: 'set-node', id: node.id, note }]);
        }
      },
      addNode: (from: string | null) => {
        const { board: current, state: now } = latest.current;
        if (current === undefined || now.draft?.posting === true) {
          return;
        }
        const id = mintNodeId((taken) => current.nodes.some((node) => node.id === taken));
        update((state) => ({
          ...state,
          draft: { node: { id, label: '', note: null }, from, posting: false },
          selected: id,
          editing: { kind: 'label', id },
        }));
      },
      removeNode: (id: string) => {
        if (nodeOf(id) === undefined) {
          return;
        }
        update((current) => ({
          ...current,
          selected: current.selected === id ? null : current.selected,
          editing: current.editing?.id === id ? null : current.editing,
        }));
        post([{ op: 'remove-node', id }]);
      },
      dismissError: () => update((current) => ({ ...current, error: null })),
    };
  }, [mutateAsync, sessionId, update]);

  return {
    selected: has(state.selected) ? state.selected : null,
    editing: state.editing !== null && has(state.editing.id) ? state.editing : null,
    draft: draftWritten ? null : state.draft,
    error: state.error,
    ...actions,
  };
}
