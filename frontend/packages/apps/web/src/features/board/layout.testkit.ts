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
