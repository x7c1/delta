import type { Point, Rect, Size } from './geometry';
import type { Graph, GraphEdge, GraphNode, Padding, PlacedGraph } from './graph';
import { shiftPastName } from './groupName';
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
import { LABEL_CLEARANCE } from './labelPlaces';
import { crossingsOf } from './laneOrder';

/**
 * Wrapping what a frame holds onto rows. ELK stands whatever no edge joins side
 * by side, however much there is. Here the parts of a frame (see
 * `groupParts.ts`) that no edge leaves are laid out one by one, from the inside
 * out, and stood on rows. ELK lays out the others, with room in the frame for
 * those rows, and is made to put them on rows too when that gives the frame, or
 * the drawing, a better shape.
 */

/** Lays a graph out, with room for the largest label on its edges. */
export type Place = (graph: Graph, label: Size | null) => Promise<PlacedGraph>;

/** The least space between two parts, px. */
const PART_GAP = 32;
/** The least space between a label centred on an edge and what stands beside that edge, px. */
const LABEL_MARGIN = 8;
/** The most times ELK runs again to move what is in frames clear of their names. */
const MAX_SHIFTS = 8;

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

/** A run laid out, and the edges it was given to put parts on rows (see `Wrapping.tiesOf`). */
interface Drawing {
  block: Block;
  ties: GraphEdge[];
}

/** What has to get a better shape for rows in `frame`. */
type Judged = (block: Block, frame: RunFrame) => Size;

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
   * A part that edges join, laid out by ELK. The parts in the frames of it are
   * put on rows where that gives a better shape: to a frame that holds groups or
   * lanes, which can be large, or else to the whole drawing, so that a few small
   * nodes stay side by side in a tall one. The deepest frames come first, as
   * rows in one make the frame around it narrower. Those at one depth are tried
   * together, and one by one only when that fails, to save runs of ELK.
   */
  private async joined(members: readonly string[]): Promise<Block> {
    const run = await this.runOf(members);
    let best: Drawing = { block: await this.laidOut(run, []), ties: [] };
    const nested = run.frames.filter((frame) => this.holdsComposite(frame));
    for (const depth of depthsOf(nested)) {
      const level = nested.filter((frame) => frame.depth === depth);
      const frames = this.breakable(level, best, rectOfFrame);
      const together = await this.onRows(run, frames, best, rectOfFrame);
      if (together !== null) {
        best = together;
      } else if (frames.length > 1) {
        for (const frame of frames) {
          best = (await this.onRows(run, [frame], best, rectOfFrame)) ?? best;
        }
      }
    }
    const whole: Judged = (block) => block;
    const others = run.frames.filter((frame) => !this.holdsComposite(frame));
    const frames = this.breakable(others, best, whole);
    return ((await this.onRows(run, frames, best, whole)) ?? best).block;
  }

  /**
   * Those of `frames` whose open parts can go on rows for a better shape. Rows
   * make what is judged taller, so only one that is too wide can gain.
   */
  private breakable(
    frames: readonly RunFrame[],
    { block }: Drawing,
    judged: Judged,
  ): RunFrame[] {
    return frames.filter(
      (frame) => isTooWide(judged(block, frame)) && this.tiesOf(frame, block).length > 0,
    );
  }

  /**
   * `drawing` with the open parts of `frames` on rows too. Null when `frames` is
   * empty, when what is judged for one of them comes no nearer to the shape
   * wanted, or when more edges cross.
   */
  private async onRows(
    run: Run,
    frames: readonly RunFrame[],
    drawing: Drawing,
    judged: Judged,
  ): Promise<Drawing | null> {
    if (frames.length === 0) {
      return null;
    }
    const added = frames.flatMap((frame) => this.tiesOf(frame, drawing.block));
    const ties = [...drawing.ties, ...added];
    const block = await this.laidOut(run, ties);
    const isBetter =
      frames.every(
        (frame) => misshape(judged(block, frame)) < misshape(judged(drawing.block, frame)),
      ) && crossingsOf(block.edges) <= crossingsOf(drawing.block.edges);
    return isBetter ? { block, ties } : null;
  }

  /** Whether there are groups or lanes, not only nodes, among the open parts of the frame. */
  private holdsComposite({ open }: RunFrame): boolean {
    return open.some(({ members }) =>
      members.some((member) => this.nesting.node(member).composite),
    );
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
   * deepest first, as the room in one makes the frame around it larger. While
   * an edge then comes near the name of a frame, ELK runs again with what is in
   * that frame further to the right.
   */
  private async laidOut(run: Run, ties: readonly GraphEdge[]): Promise<Block> {
    const rooms = new Map<string, Room>();
    /** How much wider the padding of a frame is at the left, to keep edges off its name. */
    const shifts = new Map<string, number>();
    const lay = () =>
      this.place({
        nodes: run.nodes.map((node) =>
          shifted(withRoom(node, rooms.get(node.id)), shifts.get(node.id)),
        ),
        edges: [...run.edges, ...ties],
      });
    let placed = await lay();
    const routes = () => run.edges.map(({ id }) => placed.edges.get(id) ?? []);
    const choose = ({ id, closed }: RunFrame, rightOnly = false) => {
      const [at, padding, before] = [rectOf(placed, id), this.padding(id), rooms.get(id)];
      // What a frame is shifted by counts as part of what ELK laid out in it, so
      // that the frame is judged by its whole size.
      const inner = {
        width: at.width - padding.left - padding.right - (before?.right ?? 0),
        height: at.height - padding.top - padding.bottom - (before?.bottom ?? 0),
      };
      const exits = exitsOf(at, padding, padding.bottom, routes());
      rooms.set(id, roomFor(closed, { inner, exits, around: this.around(id) }, this.gap, rightOnly));
    };

    const roomy = run.frames.filter(({ closed }) => closed.length > 0);
    for (const depth of depthsOf(roomy)) {
      roomy.filter((frame) => frame.depth === depth).forEach((frame) => choose(frame));
      placed = await lay();
    }
    const placeOf = ({ id }: RunFrame, room: Room) =>
      placeIn(room, rectOf(placed, id), this.padding(id), routes(), this.gap);
    for (let runs = 0; ; runs += 1) {
      const near = runs < MAX_SHIFTS ? this.nearNames(run, placed, routes()) : [];
      // The room can move the edges that leave a frame, to where there is no
      // place left beside them. At the right there always is one.
      const crowded = roomy.filter((frame) => placeOf(frame, roomOf(rooms, frame)) === null);
      if (near.length === 0 && crowded.length === 0) {
        break;
      }
      near.forEach(({ id, by }) => shifts.set(id, (shifts.get(id) ?? 0) + by));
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
    // The label of an edge from a node to itself is all beyond its route.
    const labelEnds = run.edges.flatMap(({ id, from, to, labelBox }) =>
      from !== to || labelBox === undefined
        ? []
        : (all.edges.get(id) ?? []).map(({ x, y }) => ({
            x: x + LABEL_CLEARANCE + labelBox.size.width,
            y,
          })),
    );
    const { x, y, width, height } = boundsOf(
      [...all.nodes.values()],
      [...[...all.edges.values()].flat(), ...labelEnds],
    );
    const block: Block = { width, height, nodes: new Map(), edges: new Map() };
    putInto(block, all, { x: -x, y: -y });
    return block;
  }

  /**
   * The frames of `run` whose names one of `routes` comes near, and how far what
   * is in each has to go to the right. Only the deepest such frames, as moving
   * what is in one can clear the name of the frame around it.
   */
  private nearNames(
    { frames }: Run,
    placed: PlacedGraph,
    routes: readonly (readonly Point[])[],
  ): { id: string; by: number }[] {
    const near = frames.flatMap(({ id, depth }) => {
      const { name } = this.nesting.node(id);
      if (name === undefined) {
        return [];
      }
      const { x, y } = rectOf(placed, id);
      const by = shiftPastName({ ...name, x: x + name.x, y: y + name.y }, routes);
      return by > 0 ? [{ id, depth, by }] : [];
    });
    const deepest = Math.max(...near.map(({ depth }) => depth));
    return near.filter(({ depth }) => depth === deepest);
  }

  /**
   * Edges that make ELK put the open parts of a frame on rows: from the lowest
   * member of a part to the highest of one in the next row. `placed` is the
   * drawing without them. No path leads out of a frame and back into it (see
   * `backEdges`), so they make no cycle.
   */
  private tiesOf({ id, open }: RunFrame, placed: PlacedGraph): GraphEdge[] {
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
    return rows.slice(1).flatMap(({ blocks: lower }, index) => {
      const upper = rows[index].blocks;
      return Array.from({ length: Math.max(upper.length, lower.length) }, (_, at) => ({
        // The NUL keeps it from being the id of an edge of the board.
        id: `\u0000tie:${id}:${index}:${at}`,
        from: upper[Math.min(at, upper.length - 1)].lowest,
        to: lower[Math.min(at, lower.length - 1)].highest,
      }));
    });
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

/** The depths `frames` are at, the deepest first. */
function depthsOf(frames: readonly RunFrame[]): number[] {
  return [...new Set(frames.map(({ depth }) => depth))].sort((a, b) => b - a);
}

function rectOfFrame(block: Block, { id }: RunFrame): Rect {
  return rectOf(block, id);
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

/** `node` with what is in it `by` px further to the right. */
function shifted(node: GraphNode, by = 0): GraphNode {
  const padding = node.padding ?? NO_PADDING;
  return by === 0 ? node : { ...node, padding: { ...padding, left: padding.left + by } };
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
