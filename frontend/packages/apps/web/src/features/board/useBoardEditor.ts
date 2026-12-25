import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SessionId } from '@delta/model';
import type { Board, BoardOp } from '@delta/wire-gen';
import { canConnect } from './connect';
import { mintNodeId, type BoardDraft } from './draft';
import { useBoardWriter } from './useBoardWriter';

/** A node or an edge of the board, by its id. */
export interface BoardItem {
  kind: 'node' | 'edge';
  id: string;
}

/** A node's text open in an input: its label or its note. */
export interface NodeEdit {
  kind: 'label' | 'note';
  /** The node's id. */
  id: string;
}

/** The text open in an input: a node's, or an edge's label. */
export type BoardEdit = NodeEdit | { kind: 'edge-label'; /** The edge's id. */ id: string };

/** The node or edge whose text `edit` is. */
export function editedItem(edit: BoardEdit): BoardItem {
  return { kind: edit.kind === 'edge-label' ? 'edge' : 'node', id: edit.id };
}

/** Whether `item` is the node `id`. */
export function isNode(item: BoardItem | null, id: string): boolean {
  return item?.kind === 'node' && item.id === id;
}

/** Whether `item` is the edge `id`. */
export function isEdge(item: BoardItem | null, id: string): boolean {
  return item?.kind === 'edge' && item.id === id;
}

/**
 * The person's editing of the board the pane shows: the node or edge
 * selected, the input open, the node being added, and why the last change was
 * refused.
 */
export interface BoardEditor {
  /** The selected node or edge, or `null`. */
  selected: BoardItem | null;
  /** The input open on a node or an edge, or `null`. */
  editing: BoardEdit | null;
  /** The node being added, until the board holds it; or `null`. */
  draft: BoardDraft | null;
  /** Why the last change was refused, until the next one; or `null`. */
  error: string | null;
  /** Select a node or an edge, or clear the selection with `null`. */
  select: (item: BoardItem | null) => void;
  /** Select what `edit` names and open the input for its text. */
  startEdit: (edit: BoardEdit) => void;
  /**
   * Close the open input: confirm `value`, or cancel with `null`. A name
   * that is empty or unchanged changes nothing (and drops a draft); an empty
   * note or edge label clears it; an unchanged one changes nothing.
   */
  finishEdit: (value: string | null) => void;
  /**
   * Start adding a node, joined by an edge from the node `from` or, with
   * `null`, unconnected: a draft with its name input open.
   */
  addNode: (from: string | null) => void;
  /** Remove the node `id` and its edges. */
  removeNode: (id: string) => void;
  /**
   * Add an edge from the node `from` to the node `to`; nothing when they are
   * the same node, or an edge already runs from `from` to `to`.
   */
  connect: (from: string, to: string) => void;
  /** Remove the edge `id`. */
  removeEdge: (id: string) => void;
  /**
   * Change the title of the board at `path`, one of the session's boards,
   * as an edit to undo like any other.
   */
  retitle: (path: string, title: string) => void;
  /**
   * Undo the person's last edit of the board, or redo the last one undone
   * (see `useBoardWriter`); nothing when there is none.
   */
  undo: () => void;
  redo: () => void;
  /** Hide the refusal message. */
  dismissError: () => void;
}

interface EditorState {
  /** The board the state belongs to; any other board starts afresh. */
  key: string;
  selected: BoardItem | null;
  editing: BoardEdit | null;
  draft: BoardDraft | null;
  error: string | null;
}

function initialState(key: string): EditorState {
  return { key, selected: null, editing: null, draft: null, error: null };
}

/**
 * The editing of the board at `path` in `sessionId`, whose newest version is
 * `board` (`undefined` while none is read). Every confirmed edit posts one
 * batch through the pane's writer (see `useBoardWriter`), which keeps it to
 * undo; a refused batch, or a refused undo or redo, says why in `error`.
 *
 * A draft is drawn on the board but not written until its name is confirmed;
 * it lasts until the board holds its node, or until the batch adding it is
 * refused. State that names a node or an edge the board no longer has (the
 * agent removed it) is dropped.
 */
export function useBoardEditor(
  sessionId: SessionId,
  path: string | null,
  board: Board | undefined,
  refetch: () => void,
): BoardEditor {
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

  const has = (item: BoardItem | null) => item !== null && holds(board, state.draft, item);
  const draftWritten =
    state.draft !== null && (board?.nodes.some((node) => node.id === state.draft?.node.id) ?? false);

  // A written draft is the board's node now, and a selection or input on a
  // node or edge the board no longer has is dropped.
  const stale =
    draftWritten ||
    (state.selected !== null && !has(state.selected)) ||
    (state.editing !== null && !has(editedItem(state.editing)));
  useEffect(() => {
    if (!stale) {
      return;
    }
    update((current) => {
      const now = latest.current.board;
      const written = now?.nodes.some((node) => node.id === current.draft?.node.id) ?? false;
      const draft = current.draft !== null && !written ? current.draft : null;
      const kept = (item: BoardItem | null) => item !== null && holds(now, draft, item);
      return {
        ...current,
        draft,
        selected: kept(current.selected) ? current.selected : null,
        editing:
          current.editing !== null && kept(editedItem(current.editing)) ? current.editing : null,
      };
    });
  }, [stale, update]);

  const writer = useBoardWriter(sessionId, {
    error: (error) => update((current) => ({ ...current, error })),
    refetch: () => latest.current.refetch(),
  });

  const actions = useMemo(() => {
    // Post `ops` to the board shown as the person's edit.
    const post = (ops: BoardOp[], onRefused?: () => void) => {
      const target = latest.current.path;
      if (target !== null) {
        writer.edit(target, ops, onRefused);
      }
    };
    // Undo or redo on the board shown.
    const onShown = (act: (path: string) => void) => () => {
      const target = latest.current.path;
      if (target !== null) {
        act(target);
      }
    };
    const nodeOf = (id: string) => latest.current.board?.nodes.find((node) => node.id === id);
    const edgeOf = (id: string) => latest.current.board?.edges.find((edge) => edge.id === id);
    // Drop the selection and the input when they are on `item`.
    const forget = (item: BoardItem) =>
      update((current) => ({
        ...current,
        selected: sameItem(current.selected, item) ? null : current.selected,
        editing:
          current.editing !== null && sameItem(editedItem(current.editing), item)
            ? null
            : current.editing,
      }));

    // The text of a node or an edge that is on the board, confirmed as
    // `value` (`null`: cancelled).
    const finishText = (editing: BoardEdit, value: string | null) => {
      if (value === null) {
        return;
      }
      const text = value.trim();
      if (editing.kind === 'edge-label') {
        const edge = edgeOf(editing.id);
        const label = text === '' ? null : text;
        if (edge !== undefined && label !== edge.label) {
          post([{ op: 'set-edge', id: edge.id, label }]);
        }
        return;
      }
      const node = nodeOf(editing.id);
      if (node === undefined) {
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
    };

    return {
      select: (item: BoardItem | null) =>
        update((current) =>
          sameItem(current.selected, item) ? current : { ...current, selected: item },
        ),
      startEdit: (edit: BoardEdit) =>
        update((current) => ({ ...current, selected: editedItem(edit), editing: edit })),
      finishEdit: (value: string | null) => {
        const { editing, draft } = latest.current.state;
        if (editing === null) {
          return;
        }
        update((current) => ({ ...current, editing: null }));
        if (draft === null || editing.kind !== 'label' || editing.id !== draft.node.id) {
          finishText(editing, value);
          return;
        }
        const text = value?.trim() ?? '';
        if (text === '' || draft.posting) {
          if (!draft.posting) {
            update((current) => ({
              ...current,
              draft: null,
              selected: draft.from === null ? null : { kind: 'node', id: draft.from },
            }));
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
            selected: isNode(current.selected, id) ? null : current.selected,
          })),
        );
      },
      addNode: (from: string | null) => {
        const { board: current, state: now } = latest.current;
        if (current === undefined || now.draft?.posting === true) {
          return;
        }
        const id = mintNodeId((taken) => current.nodes.some((node) => node.id === taken));
        update((state) => ({
          ...state,
          draft: { node: { id, label: '', note: null, lane: null }, from, posting: false },
          selected: { kind: 'node', id },
          editing: { kind: 'label', id },
        }));
      },
      removeNode: (id: string) => {
        if (nodeOf(id) === undefined) {
          return;
        }
        forget({ kind: 'node', id });
        post([{ op: 'remove-node', id }]);
      },
      connect: (from: string, to: string) => {
        const current = latest.current.board;
        if (current !== undefined && canConnect(current, from, to)) {
          post([{ op: 'add-edge', from, to }]);
        }
      },
      removeEdge: (id: string) => {
        if (edgeOf(id) === undefined) {
          return;
        }
        forget({ kind: 'edge', id });
        post([{ op: 'remove-edge', id }]);
      },
      retitle: (path: string, title: string) => writer.edit(path, [{ op: 'set-board', title }]),
      undo: onShown(writer.undo),
      redo: onShown(writer.redo),
      dismissError: () => update((current) => ({ ...current, error: null })),
    };
  }, [update, writer]);

  return {
    selected: has(state.selected) ? state.selected : null,
    editing: state.editing !== null && has(editedItem(state.editing)) ? state.editing : null,
    draft: draftWritten ? null : state.draft,
    error: state.error,
    ...actions,
  };
}

/** Whether `a` and `b` are the same node or edge, or both nothing. */
function sameItem(a: BoardItem | null, b: BoardItem | null): boolean {
  return a === b || (a !== null && b !== null && a.kind === b.kind && a.id === b.id);
}

/** Whether `board`, or `draft` for a node, has `item`. */
function holds(board: Board | undefined, draft: BoardDraft | null, item: BoardItem): boolean {
  if (item.kind === 'edge') {
    return board?.edges.some((edge) => edge.id === item.id) ?? false;
  }
  return (board?.nodes.some((node) => node.id === item.id) ?? false) || draft?.node.id === item.id;
}
