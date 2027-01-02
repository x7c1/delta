import { Icon, type IconProps } from './Icon';

/** The glyphs used in more than one part of the app. */

/** A plus: add or make something. */
export function PlusIcon(props: IconProps) {
  return (
    <Icon {...props} name="plus">
      <path d="M12 5v14M5 12h14" />
    </Icon>
  );
}

/**
 * A cross: close, dismiss or remove. Not a trash can, since nothing is kept to
 * be taken out later.
 */
export function CrossIcon(props: IconProps) {
  return (
    <Icon {...props} name="cross">
      <path d="M6 6l12 12M18 6L6 18" />
    </Icon>
  );
}

/**
 * Two chevrons to the right: close a pane at the window's right. Drawn rather
 * than the character `»`, which sits low in its line, by how much depending on
 * the font.
 */
export function ChevronsRightIcon(props: IconProps) {
  return (
    <Icon {...props} name="chevrons-right">
      <path d="M5.5 6l6 6-6 6M12.5 6l6 6-6 6" />
    </Icon>
  );
}

/** A check: done, or the current choice. */
export function CheckIcon(props: IconProps) {
  return (
    <Icon {...props} name="check">
      <path d="M5 12l5 5L19 7" />
    </Icon>
  );
}

/** A folder, filled. */
export function FolderIcon(props: IconProps) {
  return (
    <Icon {...props} name="folder">
      <path
        fill="currentColor"
        stroke="none"
        transform="scale(1.2)"
        d="M3.75 3A1.75 1.75 0 0 0 2 4.75v3.26a3.235 3.235 0 0 1 1.75-.51h12.5c.644 0 1.245.188 1.75.51V6.75A1.75 1.75 0 0 0 16.25 5h-4.836a.25.25 0 0 1-.177-.073L9.823 3.513A1.75 1.75 0 0 0 8.586 3H3.75ZM3.75 9A1.75 1.75 0 0 0 2 10.75v4.5c0 .966.784 1.75 1.75 1.75h12.5A1.75 1.75 0 0 0 18 15.25v-4.5A1.75 1.75 0 0 0 16.25 9H3.75Z"
      />
    </Icon>
  );
}
