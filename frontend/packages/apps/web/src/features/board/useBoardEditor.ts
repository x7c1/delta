import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SessionId } from '@delta/model';
import type { Board, BoardOp } from '@delta/wire-gen';
import { canConnect } from './connect';
import { containerOf, heldIn, sameContainer, type Container } from './containers';
import {
  confirmed,
  draftItem,
  draftOrigin,
  isWritten,
  mintId,
  withoutMissingContainer,
  type BoardDraft,
} from './draft';
import { editedItem, labelEdit, sameItem, type BoardEdit, type BoardItem } from './items';
import { laneSiblings } from './laneSiblings';
import { useBoardWriter, type BoardEditOps } from './useBoardWriter';

/**
 * The person's editing of the board the pane shows: the node, edge,
 * lane or group selected, the input open, the node, lane or group being added,
 * and why the last change was refused.
 */
export interface BoardEditor {
  /** The selected node, edge, lane or group, or `null`. */
  selected: BoardItem | null;
  /** The input open on a node, an edge, a lane or a group, or `null`. */
  editing: BoardEdit | null;
  /** The node, lane or group being added, until the board holds it; or `null`. */
  draft: BoardDraft | null;
  /** Why the last change was refused, until the next one; or `null`. */
  error: string | null;
  /** Select a node, an edge, a lane or a group, or clear the selection with `null`. */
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
   * Start adding an unconnected node, in the lane or the group `container` or,
   * with `null`, in neither: a draft with its name input open.
   */
  addNode: (container: Container | null) => void;
  /**
   * Start adding a node joined by an edge from the node `from`, in the same
   * lane or group as it: a draft with its name input open.
   */
  addNodeAfter: (from: string) => void;
  /**
   * Start adding a lane at the right end of those in `group` or, with `null`, of
   * those in no group: a draft with its name input open.
   */
  addLane: (group: string | null) => void;
  /** Start adding an empty group, in no group: a draft with its name input open. */
  addGroup: () => void;
  /**
   * Remove `item` from the board: a node with its edges; or a lane or a group,
   * and what was in it stays on the board, in the group around it, if any.
   */
  remove: (item: BoardItem) => void;
  /** Put the node `id` in the lane or the group `container`, or with `null` in neither. */
  moveNode: (id: string, container: Container | null) => void;
  /**
   * Put the lane or the group `item` directly in `group`, or with `null` in none:
   * a lane at the right end of the lanes there.
   */
  moveToGroup: (item: Container, group: string | null) => void;
  /** Swap the lane `id` with its sibling to the left or the right, if any. */
  moveLane: (id: string, direction: 'left' | 'right') => void;
  /**
   * Add an edge from the node `from` to the node `to`; nothing when they are
   * the same node, or an edge already runs from `from` to `to`.
   */
  connect: (from: string, to: string) => void;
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
 * it lasts until the board holds it, or until the batch adding it is
 * refused. State that names a node, an edge, a lane or a group the
 * board no longer has (the agent removed it) is dropped.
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
  const draftWritten = state.draft !== null && board !== undefined && isWritten(board, state.draft);

  // A written draft is the board's own now, and a selection or input on
  // something the board no longer has is dropped.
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
      const written =
        current.draft !== null && now !== undefined && isWritten(now, current.draft);
      const draft = written ? null : current.draft;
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
    const post = (ops: BoardEditOps, onRefused?: () => void) => {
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
    const laneOf = (id: string) => latest.current.board?.lanes.find((lane) => lane.id === id);
    const groupOf = (id: string) => latest.current.board?.groups.find((group) => group.id === id);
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

    // The text of a node, an edge, a lane or a group that is on the board, confirmed as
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
      if (editing.kind === 'lane-name') {
        const lane = laneOf(editing.id);
        if (lane !== undefined && text !== '' && text !== lane.label) {
          post([{ op: 'set-lane', id: lane.id, label: text }]);
        }
        return;
      }
      if (editing.kind === 'group-name') {
        const group = groupOf(editing.id);
        if (group !== undefined && text !== '' && text !== group.label) {
          post([{ op: 'set-group', id: group.id, label: text }]);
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

    // The operations that add `asked`. A node or a lane goes in none when the
    // board no longer has the lane or the group it was added to, and a node gets
    // no edge when the node before it is gone.
    const opsAdding = (asked: BoardDraft): BoardOp[] => {
      const { board } = latest.current;
      const draft = board === undefined ? asked : withoutMissingContainer(board, asked);
      if (draft.kind === 'group') {
        return [{ op: 'add-group', id: draft.group.id, label: draft.group.label }];
      }
      if (draft.kind === 'lane') {
        const { id, label, group } = draft.lane;
        return [{ op: 'add-lane', id, label, ...(group === null ? {} : { group }) }];
      }
      const { id, label, lane, group } = draft.node;
      const ops: BoardOp[] = [
        {
          op: 'add-node',
          id,
          label,
          ...(lane === null ? {} : { lane }),
          ...(group === null ? {} : { group }),
        },
      ];
      if (draft.from !== null && nodeOf(draft.from) !== undefined) {
        ops.push({ op: 'add-edge', from: draft.from, to: id });
      }
      return ops;
    };
    // Start adding what `make` gives for the board shown, unless the draft
    // before it is still being written.
    const startDraft = (make: (board: Board) => BoardDraft) => {
      const { board: current, state: now } = latest.current;
      if (current === undefined || now.draft?.posting === true) {
        return;
      }
      const draft = make(current);
      const item = draftItem(draft);
      update((state) => ({ ...state, draft, selected: item, editing: labelEdit(item) }));
    };
    const nodeDraft = (
      board: Board,
      from: string | null,
      container: Container | null,
    ): BoardDraft => ({
      kind: 'node',
      node: { id: mintId('n', board.nodes), label: '', note: null, ...heldIn(container) },
      from,
      posting: false,
    });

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
        if (draft === null || !sameItem(editedItem(editing), draftItem(draft))) {
          finishText(editing, value);
          return;
        }
        if (draft.posting) {
          return;
        }
        const text = value?.trim() ?? '';
        if (text === '') {
          update((current) => ({ ...current, draft: null, selected: draftOrigin(draft) }));
          return;
        }
        const posted = confirmed(draft, text);
        const item = draftItem(posted);
        update((current) => ({ ...current, draft: posted }));
        post(opsAdding(posted), () =>
          update((current) => ({
            ...current,
            draft:
              current.draft !== null && sameItem(draftItem(current.draft), item)
                ? null
                : current.draft,
            selected: sameItem(current.selected, item) ? null : current.selected,
          })),
        );
      },
      addNode: (container: Container | null) =>
        startDraft((board) => nodeDraft(board, null, container)),
      addNodeAfter: (from: string) =>
        startDraft((board) => {
          const node = nodeOf(from);
          return nodeDraft(board, from, node === undefined ? null : containerOf(node));
        }),
      addLane: (group: string | null) =>
        startDraft((board) => ({
          kind: 'lane',
          lane: { id: mintId('l', board.lanes), label: '', group },
          posting: false,
        })),
      addGroup: () =>
        startDraft((board) => ({
          kind: 'group',
          group: { id: mintId('g', board.groups), label: '', group: null },
          posting: false,
        })),
      remove: (item: BoardItem) => {
        if (!holds(latest.current.board, null, item)) {
          return;
        }
        forget(item);
        post([removal(item)]);
      },
      moveNode: (id: string, container: Container | null) =>
        post((board) => {
          const node = board.nodes.find((candidate) => candidate.id === id);
          if (node === undefined || sameContainer(containerOf(node), container)) {
            return [];
          }
          // Putting it in a lane takes it out of its group, and the other way round; to
          // leave both, the one it is in is cleared.
          const kind = container?.kind ?? (node.lane === null ? 'group' : 'lane');
          return [{ op: 'set-node', id, [kind]: container?.id ?? null }];
        }),
      moveToGroup: ({ kind, id }: Container, group: string | null) =>
        post((board) => {
          const items = kind === 'lane' ? board.lanes : board.groups;
          const item = items.find((candidate) => candidate.id === id);
          return item === undefined || item.group === group
            ? []
            : [{ op: `set-${kind}`, id, group }];
        }),
      moveLane: (id: string, direction: 'left' | 'right') =>
        post(({ lanes }) => {
          const siblings = laneSiblings(lanes, id);
          const at = siblings.findIndex((lane) => lane.id === id);
          if (at === -1 || at === (direction === 'left' ? 0 : siblings.length - 1)) {
            return [];
          }
          const before =
            direction === 'left' ? siblings[at - 1].id : (siblings[at + 2]?.id ?? null);
          return [{ op: 'set-lane', id, before }];
        }),
      connect: (from: string, to: string) => {
        const current = latest.current.board;
        if (current !== undefined && canConnect(current, from, to)) {
          post([{ op: 'add-edge', from, to }]);
        }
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

/** The operation that removes `item`. */
function removal({ kind, id }: BoardItem): BoardOp {
  switch (kind) {
    case 'node':
      return { op: 'remove-node', id };
    case 'edge':
      return { op: 'remove-edge', id };
    case 'lane':
      return { op: 'remove-lane', id };
    case 'group':
      return { op: 'remove-group', id };
  }
}

/** Whether `board`, or `draft`, has `item`. */
function holds(board: Board | undefined, draft: BoardDraft | null, item: BoardItem): boolean {
  if (draft !== null && sameItem(draftItem(draft), item)) {
    return true;
  }
  const isIt = ({ id }: { id: string }) => id === item.id;
  switch (item.kind) {
    case 'node':
      return board?.nodes.some(isIt) ?? false;
    case 'edge':
      return board?.edges.some(isIt) ?? false;
    case 'lane':
      return board?.lanes.some(isIt) ?? false;
    case 'group':
      return board?.groups.some(isIt) ?? false;
  }
}
