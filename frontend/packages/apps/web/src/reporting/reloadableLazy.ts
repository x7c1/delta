import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

/** A lazily loaded component whose failed load can be made again. */
export interface ReloadableLazy<Props> {
  /**
   * The component to render: the same one each time, until its code fails to
   * load. After that, a new one that loads the code again.
   */
  current: () => LazyExoticComponent<ComponentType<Props>>;
  /**
   * Whether the last load failed; a crash of a component that did load does not
   * count. After a failed load, loading again may not be enough: WebKit, the
   * engine of the installed app, keeps a failed `import()` until the page is
   * reloaded and fails the next one at once. Offer a reload as well.
   */
  loadFailed: () => boolean;
}

/**
 * Like `React.lazy`, which keeps a failed load for good, except that
 * `current()` gives a fresh component after a failure.
 *
 * Call `current()` outside the `RegionFrame` that fences the component, and
 * keep what it returned until the region is rendered anew: a component that
 * asked for it on every render would load again and again instead of crashing.
 */
export function reloadableLazy<Props>(
  load: () => Promise<ComponentType<Props>>,
): ReloadableLazy<Props> {
  let component: LazyExoticComponent<ComponentType<Props>> | null = null;
  let failed = false;
  return {
    current: () => {
      component ??= lazy(async () => {
        try {
          const loaded = await load();
          failed = false;
          return { default: loaded };
        } catch (error) {
          failed = true;
          component = null;
          throw error;
        }
      });
      return component;
    },
    loadFailed: () => failed,
  };
}
