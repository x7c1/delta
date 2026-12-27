import type { Rect, Size } from './geometry';
import type { Graph, GraphEdge, GraphNode, Padding, PlacedGraph } from './graph';
import { nestingOf, type Nesting, type Part } from './groupParts';
import { exitsOf, placeIn, roomFor, type Room } from './groupRoom';
import {
  bestRows,
  boundsOf,
  isTooWide,
  misshape,
  putInto,
  stacked,
  type Around,
  type Block,
  type Gap,
} from './groupRows';
import { crossingsOf } from './laneOrder';

/**
 * Wrapping what a frame holds onto rows. ELK stands whatever no edge joins side
 * by side, however much there is. Here the parts of a frame (see
 * `groupParts.ts`) that no edge leaves are laid out one by one, from the inside
 * out, and stood on rows. ELK lays out the others, with room in the frame for
 * those rows, and is made to put them on rows too when that gives the drawing a
 * better shape.
 */

/** Lays a graph out, with room for the largest label on its edges. */
export type Place = (graph: Graph, label: Size | null) => Promise<PlacedGraph>;

/** The least space between two parts, px. */
const PART_GAP = 32;
/** The least space between a label centred on an edge and what stands beside that edge, px. */
const LABEL_MARGIN = 8;

const NO_PADDING: Padding = { top: 0, left: 0, right: 0, bottom: 0 };

/** `place`, with what no edge joins in a frame, or outside them all, on rows. */
export function wrapped(place: Place): Place {
  return async (graph, label) => {
    const gap = {
      x: Math.max(PART_GAP, Math.ceil((label?.width ?? 0) / 2 + LABEL_MARGIN)),
      y: PART_GAP,
    };
    const wrapping = new Wrapping(nestingOf(graph), (part) => place(part, label), gap);
    return wrapping.pack(undefined);
  };
}

/** A frame in a run of ELK, with some of what is in it left out or to be put on rows. */
interface RunFrame {
  id: string;
  /** How many frames of the run it is in. */
  depth: number;
  /** The parts ELK lays out in it. */
  open: Part[];
  /** The others, laid out, as `Wrapping.sections` gives them. */
  closed: Block[][];
}

/** What one run of ELK lays out. */
interface Run {
  nodes: GraphNode[];
  edges: GraphEdge[];
  frames: RunFrame[];
}

class Wrapping {
  constructor(
    private readonly nesting: Nesting,
    private readonly place: (graph: Graph) => Promise<PlacedGraph>,
    private readonly gap: Gap,
  ) {}

  /** What is in `frame`, or in no frame, when none of its parts has an edge out of it. */
  async pack(frame: string | undefined): Promise<Block> {
    const parts = this.nesting.partsOf(frame);
    if (parts.length === 0) {
      return { width: 0, height: 0, nodes: new Map(), edges: new Map() };
    }
    const around = frame === undefined ? (inner: Size) => inner : this.around(frame);
    return stacked(bestRows(await this.sections(parts), this.gap, around), this.gap);
  }

  /** `parts` laid out: those with a shape of their own, then the single nodes. */
  private async sections(parts: readonly Part[]): Promise<Block[][]> {
    const shaped: Block[] = [];
    const single: Block[] = [];
    for (const { members } of parts) {
      const isSingle = members.length === 1 && !this.nesting.node(members[0]).composite;
      (isSingle ? single : shaped).push(await this.block(members));
    }
    return [shaped, single].filter((section) => section.length > 0);
  }

  /** One part that no edge leaves, laid out. */
  private async block(members: readonly string[]): Promise<Block> {
    const [id] = members;
    if (members.length > 1 || this.nesting.edgesAmong(new Set([id])).length > 0) {
      return this.joined(members);
    }
    if (this.nesting.isLeaf(id)) {
      const { width, height } = this.nesting.node(id);
      return framed(id, { width, height });
    }
    const inner = await this.pack(id);
    const block = framed(id, this.around(id)(inner));
    putInto(block, inner, {
      // In the middle of a frame that is wider for its name.
      x: (block.width - inner.width + this.padding(id).left - this.padding(id).right) / 2,
      y: this.padding(id).top,
    });
    return block;
  }

  /**
   * A part that edges join, laid out by ELK. The parts in a frame of it are put
   * on rows when the drawing gets a better shape by it. Rows make it taller, so
   * only one that is too wide can gain.
   */
  private async joined(members: readonly string[]): Promise<Block> {
    const run = await this.runOf(members);
    const beside = await this.laidOut(run, []);
    const ties = isTooWide(beside) ? this.tiesOf(run, beside) : [];
    if (ties.length === 0) {
      return beside;
    }
    const onRows = await this.laidOut(run, ties);
    return misshape(onRows) < misshape(beside) &&
      crossingsOf(onRows.edges) <= crossingsOf(beside.edges)
      ? onRows
      : beside;
  }

  /** The run of ELK for `members`, without the parts that no edge leaves in the frames among them. */
  private async runOf(members: readonly string[]): Promise<Run> {
    const kept = new Set<string>();
    const frames: RunFrame[] = [];
    const keep = async (id: string, depth: number) => {
      kept.add(id);
      if (this.nesting.isLeaf(id)) {
        return;
      }
      const parts = this.nesting.partsOf(id);
      const open = parts.filter((part) => !part.closed);
      const closed = await this.sections(parts.filter((part) => part.closed));
      frames.push({ id, depth, open, closed });
      for (const member of open.flatMap((part) => part.members)) {
        await keep(member, depth + 1);
      }
    };
    for (const member of members) {
      await keep(member, 0);
    }
    const outermost = new Set(members);
    return {
      nodes: this.nesting
        .inOrder(kept)
        .map((node) => (outermost.has(node.id) ? { ...node, parent: undefined } : node)),
      edges: this.nesting.edgesAmong(kept),
      frames,
    };
  }

  /**
   * `run` laid out, with `ties` as further edges for ELK that the result does
   * not have. ELK runs once to see how large the frames are, and then once for
   * each depth at which frames need room for what was left out of them: the
   * deepest first, as the room in one makes the frame around it larger.
   */
  private async laidOut(run: Run, ties: readonly GraphEdge[]): Promise<Block> {
    const rooms = new Map<string, Room>();
    const lay = () =>
      this.place({
        nodes: run.nodes.map((node) => withRoom(node, rooms.get(node.id))),
        edges: [...run.edges, ...ties],
      });
    let placed = await lay();
    const routes = () => run.edges.map(({ id }) => placed.edges.get(id) ?? []);
    const choose = ({ id, closed }: RunFrame, rightOnly = false) => {
      const [at, padding, before] = [rectOf(placed, id), this.padding(id), rooms.get(id)];
      const inner = {
        width: at.width - padding.left - padding.right - (before?.right ?? 0),
        height: at.height - padding.top - padding.bottom - (before?.bottom ?? 0),
      };
      const exits = exitsOf(at, padding, padding.bottom, routes());
      rooms.set(id, roomFor(closed, { inner, exits, around: this.around(id) }, this.gap, rightOnly));
    };

    const roomy = run.frames.filter(({ closed }) => closed.length > 0);
    const depths = [...new Set(roomy.map(({ depth }) => depth))].sort((a, b) => b - a);
    for (const depth of depths) {
      roomy.filter((frame) => frame.depth === depth).forEach((frame) => choose(frame));
      placed = await lay();
    }
    const placeOf = ({ id }: RunFrame, room: Room) =>
      placeIn(room, rectOf(placed, id), this.padding(id), routes(), this.gap);
    for (;;) {
      // The room can move the edges that leave a frame, to where there is no
      // place left beside them. At the right there always is one.
      const crowded = roomy.filter((frame) => placeOf(frame, roomOf(rooms, frame)) === null);
      if (crowded.length === 0) {
        break;
      }
      crowded.forEach((frame) => choose(frame, true));
      placed = await lay();
    }

    const all: PlacedGraph = {
      nodes: new Map(placed.nodes),
      edges: new Map(run.edges.map(({ id }, index) => [id, [...routes()[index]]])),
    };
    for (const frame of roomy) {
      const room = roomOf(rooms, frame);
      const at = placeOf(frame, room);
      if (at !== null) {
        putInto(all, room.block, at);
      }
    }
    const { x, y, width, height } = boundsOf([...all.nodes.values()], [...all.edges.values()].flat());
    const block: Block = { width, height, nodes: new Map(), edges: new Map() };
    putInto(block, all, { x: -x, y: -y });
    return block;
  }

  /**
   * Edges that make ELK put the open parts of each frame on rows: from the
   * lowest member of a part to the highest of one in the next row. `placed` is
   * the run laid out without them. No path leads out of a frame and back into
   * it (see `backEdges`), so they make no cycle.
   */
  private tiesOf({ frames }: Run, placed: PlacedGraph): GraphEdge[] {
    const ties: GraphEdge[] = [];
    for (const { id, open } of frames) {
      const blocks = open.map(({ members }) => {
        const rects = members.map((member) => ({ member, rect: rectOf(placed, member) }));
        const { width, height } = boundsOf(rects.map(({ rect }) => rect));
        const highest = rects.reduce((a, b) => (b.rect.y < a.rect.y ? b : a));
        const lowest = rects.reduce((a, b) =>
          b.rect.y + b.rect.height > a.rect.y + a.rect.height ? b : a,
        );
        return { width, height, highest: highest.member, lowest: lowest.member };
      });
      const { rows } = bestRows([blocks], this.gap, this.around(id));
      rows.slice(1).forEach(({ blocks: lower }, index) => {
        const upper = rows[index].blocks;
        for (let at = 0; at < Math.max(upper.length, lower.length); at += 1) {
          ties.push({
            // The NUL keeps it from being the id of an edge of the board.
            id: `\u0000tie:${ties.length}`,
            from: upper[Math.min(at, upper.length - 1)].lowest,
            to: lower[Math.min(at, lower.length - 1)].highest,
          });
        }
      });
    }
    return ties;
  }

  private padding(frame: string): Padding {
    return this.nesting.node(frame).padding ?? NO_PADDING;
  }

  /** The size of `frame` around contents of a given size. */
  private around(frame: string): Around {
    const { width, height } = this.nesting.node(frame);
    const { top, left, right, bottom } = this.padding(frame);
    return (inner) => ({
      width: Math.max(width, inner.width + left + right),
      height: Math.max(height, inner.height + top + bottom),
    });
  }
}

/** The node `id` of `size` on its own. */
function framed(id: string, size: Size): Block {
  return { ...size, nodes: new Map([[id, { x: 0, y: 0, ...size }]]), edges: new Map() };
}

function withRoom(node: GraphNode, room: Room | undefined): GraphNode {
  if (room === undefined) {
    return node;
  }
  const padding = node.padding ?? NO_PADDING;
  return {
    ...node,
    height: Math.max(node.height, padding.top + room.block.height + padding.bottom),
    padding: {
      ...padding,
      right: padding.right + room.right,
      bottom: padding.bottom + room.bottom,
    },
  };
}

function roomOf(rooms: ReadonlyMap<string, Room>, { id }: RunFrame): Room {
  const room = rooms.get(id);
  if (room === undefined) {
    throw new Error(`no room in the frame ${id}`);
  }
  return room;
}

function rectOf(placed: PlacedGraph, id: string): Rect {
  const rect = placed.nodes.get(id);
  if (rect === undefined) {
    throw new Error(`the layout has no place for ${id}`);
  }
  return rect;
}
