import Elk from 'elkjs/lib/elk.bundled.js';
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
  const elk = new Elk();
  let runs = 0;
  setLayoutEngineFactory(() => ({
    layout: (graph) => {
      runs += 1;
      return elk.layout(graph);
    },
    terminate: () => {},
  }));
  return () => runs;
}
