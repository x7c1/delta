import Elk, { type ElkNode } from 'elkjs/lib/elk.bundled.js';
import { setLayoutEngineFactory, type LayoutEngine } from './layout';

/** What the layout's tests and the board pane's share. */

/**
 * Make every layout run on engines that never answer, and return them as they
 * are made, each with whether it was stopped. Undone by
 * `setLayoutEngineFactory(null)`.
 */
export function stalledEngines(): { terminated: boolean }[] {
  const engines: { terminated: boolean }[] = [];
  setLayoutEngineFactory((): LayoutEngine => {
    const made = { terminated: false };
    engines.push(made);
    return {
      layout: () => new Promise<never>(() => {}),
      terminate: () => {
        made.terminated = true;
      },
    };
  });
  return engines;
}

/** Count the runs of ELK from here on. Undone by `setLayoutEngineFactory(null)`. */
export function countRuns(): () => number {
  const work = countWork();
  return () => work().runs;
}

/** The work handed to ELK: how many runs, and how many nodes they laid out together. */
export interface ElkWork {
  runs: number;
  /** Every node and frame below the root of each graph, summed over the runs. */
  nodes: number;
}

/**
 * Count the work handed to ELK from here on, which, unlike the time a layout
 * takes, does not change with how busy the machine is. Undone by
 * `setLayoutEngineFactory(null)`.
 */
export function countWork(): () => ElkWork {
  const elk = new Elk();
  const work: ElkWork = { runs: 0, nodes: 0 };
  const below = ({ children = [] }: ElkNode): number =>
    children.reduce((sum, child) => sum + 1 + below(child), 0);
  setLayoutEngineFactory(() => ({
    layout: (graph) => {
      work.runs += 1;
      work.nodes += below(graph);
      return elk.layout(graph);
    },
    terminate: () => {},
  }));
  return () => ({ ...work });
}
