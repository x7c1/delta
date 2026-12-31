import type { Root, Table, TableCell } from "mdast";
import { visit } from "unist-util-visit";

/**
 * The class a table gets when its first column is a column of bold labels;
 * index.css de-bolds that column only under it.
 */
export const BOLD_FIRST_COLUMN_CLASS = "bold-first-column";

/** Whether a cell's whole content is one strong, whitespace aside. */
function isWhollyBold(cell: TableCell | undefined): boolean {
  if (cell === undefined) return false;
  const content = cell.children.filter(
    (child) => !(child.type === "text" && child.value.trim() === ""),
  );
  return content.length === 1 && content[0]?.type === "strong";
}

/**
 * Marks a GFM table whose first column is wholly bold in every body row.
 *
 * Claude tends to bold the whole first column of a table, which reads as noise
 * in a dense grid, so that one pattern is de-bolded. Bold anywhere else in a
 * table is kept, since an answer uses it on purpose to make a cell or a row
 * stand out. Whether *every* row is bold cannot be asked of CSS without
 * `:has()` gymnastics, so it is decided here, on the parsed tree, and the
 * table carries the answer as a class. The header row (the first row of an
 * mdast table) is not counted, and a table with no body rows is never marked.
 *
 * With `streaming`, the text is a reply still being written, so the last body
 * row of the last table may be a row half typed (`|`, `| **be`), whose first
 * cell is not yet wholly bold. That row is left out of the decision, or a
 * table of bold labels would lose its mark at each new row and its first
 * column would flash between bold and normal. It is left out only while the
 * text still ends in that table: once something follows it, the table is
 * finished, and leaving out a real last row (a plain "Total" row, say) would
 * de-bold the labels for as long as the rest of the reply streams. A finished
 * text counts every row, an empty first cell in the last one included.
 */
export function remarkMarkBoldFirstColumn(
  options: { streaming?: boolean } = {},
) {
  const streaming = options.streaming ?? false;
  return (tree: Root) => {
    const tables: Table[] = [];
    visit(tree, "table", (table) => {
      tables.push(table);
    });
    const textEnd = tree.children.at(-1)?.position?.end.offset;
    tables.forEach((table, index) => {
      const beingWritten =
        streaming &&
        index === tables.length - 1 &&
        table.position?.end.offset === textEnd;
      const pending = beingWritten ? 1 : 0;
      const body = table.children.slice(1, table.children.length - pending);
      if (body.length === 0) return;
      if (!body.every((row) => isWhollyBold(row.children[0]))) return;
      table.data = {
        ...table.data,
        hProperties: {
          ...table.data?.hProperties,
          className: [BOLD_FIRST_COLUMN_CLASS],
        },
      };
    });
  };
}
