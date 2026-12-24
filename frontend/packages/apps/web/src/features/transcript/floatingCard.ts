/**
 * Shared chrome for the transcript pane's cards: the floating bottom notices
 * card and composer card that hover over the conversation, plus the in-flow
 * breadcrumb card that sits in the top region above it. A full border,
 * rounded corners, an opaque surface fill that occludes the conversation
 * beneath, and a shadow so the card reads as lifted above its surroundings
 * rather than fused to them. Per-card padding is applied at each use site.
 *
 * The shadow routes through `--delta-card-shadow` (rather than a literal
 * `shadow-md`) so the visual-effects gate can drop it under
 * `[data-effects='flat']` without touching functional overlay shadows; see the
 * token definition in src/index.css.
 */
export const FLOATING_CARD_CLASS =
  'rounded-md border border-border-default bg-surface shadow-(--delta-card-shadow)';

/**
 * A small menu floating over a reply's text: the selection's, and the one that
 * copies code or opens a path. It lies over text of its own size and colour, so its edge is
 * the strong border, and its items are {@link FLOATING_MENU_ITEM_CLASS}.
 */
export const FLOATING_MENU_CLASS =
  'flex flex-col gap-0.5 rounded-md border border-border-strong bg-surface p-0.5 shadow-(--delta-card-shadow)';

/**
 * An item of that menu, on a `sm` ghost `Button`: an icon, muted, and a name in
 * the full text colour, with room around them. One item is 32px tall, and the
 * menu around it 38px.
 */
export const FLOATING_MENU_ITEM_CLASS = 'gap-2 px-2.5 py-1.5 text-fg';
