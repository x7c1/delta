import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { Node, ReactFlowProps } from '@xyflow/react';
import type { Board } from '@delta/wire-gen';
import { NO_CHANGES } from './changes';
import type { Rect } from './layout';
import { BoardView } from './BoardView';
import type { BoardEditor } from './useBoardEditor';
import type { PlacedBoard } from './useBoardLayout';

/**
 * What `BoardView` hands React Flow, which a rendered pane cannot show: React
 * Flow keeps a node's `measured` in its store, not the DOM.
 */

// The nodes of every render of React Flow, newest last.
const { handed } = vi.hoisted(() => ({ handed: [] as Node[][] }));

vi.mock('@xyflow/react', async (importOriginal) => {
  const original = await importOriginal<typeof import('@xyflow/react')>();
  return {
    ...original,
    ReactFlow: (props: ReactFlowProps) => {
      handed.push(props.nodes ?? []);
      return <original.ReactFlow {...props} />;
    },
  };
});

afterEach(() => {
  cleanup();
  handed.length = 0;
});

/** A board of `labels`, one node each, stacked, with an edge between the first two. */
function placedBoard(labels: string[], width: number): PlacedBoard {
  const board: Board = {
    id: 'board',
    title: 'Board',
    groups: [],
    lanes: [],
    nodes: labels.map((label, index) => ({ id: `n${index}`, label, note: null, lane: null, group: null })),
    edges: [{ id: 'e0', from: 'n0', to: 'n1', label: null }],
  };
  const rects = new Map<string, Rect>(
    board.nodes.map((node, index) => [node.id, { x: 0, y: index * 100, width, height: 40 }]),
  );
  return {
    board,
    revision: labels.join('/'),
    draft: null,
    removing: NO_CHANGES,
    measured: new Map(
      board.nodes.map((node) => [
        node.id,
        { labelLines: [node.label], noteLines: [], size: { width, height: 40 } },
      ]),
    ),
    layout: {
      nodes: rects,
      edges: new Map([
        [
          'e0',
          [
            { x: width / 2, y: 40 },
            { x: width / 2, y: 100 },
          ],
        ],
      ]),
      lanes: new Map(),
      groups: new Map(),
    },
    labels: new Map(),
    bounds: { x: -10, y: -10, width: width + 20, height: labels.length * 100 },
  };
}

/** An editor with nothing selected, that does nothing. */
const IDLE_EDITOR: BoardEditor = {
  selected: null,
  editing: null,
  draft: null,
  error: null,
  select: () => {},
  startEdit: () => {},
  finishEdit: () => {},
  addNode: () => {},
  addNodeAfter: () => {},
  addLane: () => {},
  addGroup: () => {},
  moveNode: () => {},
  moveToGroup: () => {},
  moveLane: () => {},
  remove: () => {},
  connect: () => {},
  retitle: () => {},
  undo: () => {},
  redo: () => {},
  dismissError: () => {},
};

/** No comments, and a drawer that never opens. */
const NO_COMMENTS = {
  badges: new Map(),
  shown: null,
  reveal: null,
  restored: false,
  click: () => {},
  takesDoubleClick: () => false,
  open: () => {},
  close: () => {},
};

function View({ placed }: { placed: PlacedBoard }) {
  return (
    <BoardView
      placed={placed}
      editor={IDLE_EDITOR}
      writtenByPerson={() => false}
      comments={NO_COMMENTS}
    />
  );
}

function expectAllMeasured(nodes: Node[]) {
  expect(nodes.length).toBeGreaterThan(0);
  for (const node of nodes) {
    expect(node.measured, node.id).toEqual({ width: node.width, height: node.height });
  }
}

describe('BoardView', () => {
  it('hands React Flow every node as measured, after updates too', () => {
    const first = placedBoard(['a', 'b'], 120);
    const { rerender } = render(<View placed={first} />);
    expectAllMeasured(handed[handed.length - 1]);

    const second = placedBoard(['a', 'b', 'c'], 160);
    rerender(<View placed={second} />);
    const latest = handed[handed.length - 1];
    expect(latest).toHaveLength(4); // three board nodes and the bounds node
    expect(latest.find((node) => node.type === 'bounds')?.measured).toEqual({
      width: 180,
      height: 300,
    });
    expectAllMeasured(latest);

    rerender(<View placed={placedBoard(['a', 'b'], 140)} />);
    expectAllMeasured(handed[handed.length - 1]);
  });
});
