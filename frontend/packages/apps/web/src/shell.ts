/**
 * Which native shell, if any, the page is running inside.
 *
 * The desktop shells mark `<html data-shell="…">` before the page's scripts
 * run: `tauri-macos` from delta-desktop's `macos_title_bar.rs`, `tauri-linux`
 * from its `quit_shortcut.rs`. The browser does not.
 */
export const MACOS_SHELL = 'tauri-macos';
export const LINUX_SHELL = 'tauri-linux';

/** Whether the page is inside the macOS desktop shell. */
export function isMacosShell(): boolean {
  return document.documentElement.dataset.shell === MACOS_SHELL;
}

/** Whether the page is inside the Linux desktop shell. */
export function isLinuxShell(): boolean {
  return document.documentElement.dataset.shell === LINUX_SHELL;
}

/**
 * What the document title ends with while the terminal has focus. The Linux
 * shell follows the title (see `quit_shortcut.rs`, which holds the same
 * string) and lets Ctrl-Q through to the terminal instead of quitting.
 */
export const TERMINAL_FOCUSED_TITLE_SUFFIX = ' [terminal focused]';

/**
 * Tell the Linux shell whether the terminal has focus, by adding or removing
 * {@link TERMINAL_FOCUSED_TITLE_SUFFIX} on the document title. Does nothing
 * outside the Linux shell, so the browser's tab title never changes.
 */
export function reportTerminalFocus(focused: boolean): void {
  if (!isLinuxShell()) {
    return;
  }
  const base = document.title.endsWith(TERMINAL_FOCUSED_TITLE_SUFFIX)
    ? document.title.slice(0, -TERMINAL_FOCUSED_TITLE_SUFFIX.length)
    : document.title;
  document.title = focused ? base + TERMINAL_FOCUSED_TITLE_SUFFIX : base;
}

/** The script message handlers WebKitGTK gives the page in the Linux shell. */
interface ShellMessages {
  webkit?: {
    messageHandlers?: {
      titleBarColors?: { postMessage: (message: string) => void };
    };
  };
}

/**
 * Send the Linux shell the applied theme's colours for its title bar (see
 * `linux_title_bar.rs`): `background;text;border`, each an `R G B` triple. The
 * background is the app root's, so the bar reads as part of the page. Does
 * nothing outside the Linux shell.
 */
export function reportTitleBarColors(): void {
  if (!isLinuxShell()) {
    return;
  }
  const style = getComputedStyle(document.documentElement);
  const colors = ['surface-elevated', 'fg', 'border'].map((name) =>
    style.getPropertyValue(`--delta-color-${name}`).trim(),
  );
  (window as ShellMessages).webkit?.messageHandlers?.titleBarColors?.postMessage(
    colors.join(';'),
  );
}
