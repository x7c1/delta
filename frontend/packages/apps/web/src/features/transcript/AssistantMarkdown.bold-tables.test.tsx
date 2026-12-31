/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { AssistantMarkdown } from "./AssistantMarkdown";
import { BOLD_FIRST_COLUMN_CLASS } from "./boldFirstColumn";

// Read from disk: the test setup turns every CSS import, `?raw` included,
// into an empty string.
const stylesheet = readFileSync(
  resolve(import.meta.dirname, "../../index.css"),
  "utf8",
);

/**
 * The selectors of every rule in index.css that sets `font-weight: normal` on
 * a `strong` or `b`. The test setup does not load stylesheets, so instead of
 * computing styles the tests ask whether an element matches one of the rules
 * that would de-bold it.
 */
const deboldingSelectors: string[] = (() => {
  const withoutComments = stylesheet.replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors: string[] = [];
  for (const [, prelude, body] of withoutComments.matchAll(
    /([^{}]+)\{([^{}]*)\}/g,
  )) {
    if (!/font-weight:\s*normal/.test(body ?? "")) continue;
    for (const selector of (prelude ?? "").split(",")) {
      const trimmed = selector.trim();
      if (/(^|[\s>+~])(strong|b)(\W|$)/.test(trimmed)) {
        selectors.push(trimmed);
      }
    }
  }
  return selectors;
})();

function isDebolded(element: Element): boolean {
  return deboldingSelectors.some((selector) => element.matches(selector));
}

function tableOf(container: HTMLElement): HTMLTableElement {
  const table = container.querySelector("table");
  if (table === null) throw new Error("no table rendered");
  return table;
}

function renderTable(rows: string[]) {
  const text = ["| Name | Note |", "| --- | --- |", ...rows].join("\n");
  const { container } = render(<AssistantMarkdown text={text} />);
  return tableOf(container);
}

function bodyStrongs(table: HTMLTableElement, column: number): Element[] {
  return [...table.querySelectorAll("tbody tr")].flatMap((row) => [
    ...(row.children[column]?.querySelectorAll("strong") ?? []),
  ]);
}

describe("AssistantMarkdown bold in tables", () => {
  it("finds the de-bolding rules in the stylesheet", () => {
    expect(deboldingSelectors.length).toBeGreaterThan(0);
  });

  it("de-bolds a first column that is wholly bold in every body row", () => {
    const table = renderTable(["| **alpha** | one |", "| **beta** | two |"]);
    expect(table).toHaveClass(BOLD_FIRST_COLUMN_CLASS);
    const strongs = bodyStrongs(table, 0);
    expect(strongs).toHaveLength(2);
    for (const strong of strongs) expect(isDebolded(strong)).toBe(true);
  });

  it("de-bolds a nested strong inside a de-bolded first cell too", () => {
    // `****x****` parses into a strong inside a strong; the inner one would
    // otherwise keep its own 600 weight.
    const table = renderTable([
      "| ****alpha**** | one |",
      "| **beta** | two |",
    ]);
    expect(table).toHaveClass(BOLD_FIRST_COLUMN_CLASS);
    const strongs = bodyStrongs(table, 0);
    expect(strongs).toHaveLength(3);
    for (const strong of strongs) expect(isDebolded(strong)).toBe(true);
  });

  it("does not count the header row when deciding", () => {
    // The header's first cell is plain, yet every body row's is bold.
    const table = renderTable(["| **alpha** | one |"]);
    expect(table).toHaveClass(BOLD_FIRST_COLUMN_CLASS);
  });

  it("de-bolds bold in the header row", () => {
    const { container } = render(
      <AssistantMarkdown
        text={["| **Name** | Note |", "| --- | --- |", "| a | b |"].join("\n")}
      />,
    );
    const strong = container.querySelector("th strong");
    expect(strong).not.toBeNull();
    expect(isDebolded(strong!)).toBe(true);
  });

  it.each([
    ["plain text", "| gamma | three |"],
    ["partial bold", "| **gamma** extra | three |"],
    ["an empty cell", "|  | three |"],
  ])("keeps the first column bold when one row has %s there", (_shape, row) => {
    const table = renderTable([
      "| **alpha** | one |",
      row,
      "| **beta** | two |",
    ]);
    expect(table).not.toHaveClass(BOLD_FIRST_COLUMN_CLASS);
    for (const strong of bodyStrongs(table, 0)) {
      expect(isDebolded(strong)).toBe(false);
    }
  });

  it("keeps a wholly bold first cell bold when it is the only one", () => {
    const table = renderTable(["| **alpha** | one |", "| beta | two |"]);
    expect(table).not.toHaveClass(BOLD_FIRST_COLUMN_CLASS);
    const [strong] = bodyStrongs(table, 0);
    expect(strong).toBeDefined();
    expect(isDebolded(strong!)).toBe(false);
  });

  it("never de-bolds bold in another column", () => {
    for (const rows of [
      ["| **alpha** | **one** |", "| **beta** | two **2** |"],
      ["| alpha | **one** |", "| beta | **two** |"],
    ]) {
      const table = renderTable(rows);
      const strongs = bodyStrongs(table, 1);
      expect(strongs.length).toBeGreaterThan(0);
      for (const strong of strongs) expect(isDebolded(strong)).toBe(false);
    }
  });

  it("still de-bolds the leading bold of a list item", () => {
    const { container } = render(
      <AssistantMarkdown text={"- **Term**: meaning with **emphasis**"} />,
    );
    const [label, emphasis] = container.querySelectorAll("li strong");
    expect(isDebolded(label!)).toBe(true);
    expect(isDebolded(emphasis!)).toBe(false);
  });

  describe("while a reply streams", () => {
    const halfTyped = [
      "| Name | Note |",
      "| --- | --- |",
      "| **alpha** | one |",
      "| **beta** | two |",
      "| **be",
    ].join("\n");

    it("keeps the mark while the next row is half typed", () => {
      const { container } = render(
        <AssistantMarkdown text={halfTyped} streaming />,
      );
      const table = tableOf(container);
      // The half-typed row is parsed as a body row of its own.
      expect(table.querySelectorAll("tbody tr")).toHaveLength(3);
      expect(table).toHaveClass(BOLD_FIRST_COLUMN_CLASS);
    });

    it("does not mark the same text rendered as a finished message", () => {
      const { container } = render(<AssistantMarkdown text={halfTyped} />);
      expect(tableOf(container)).not.toHaveClass(BOLD_FIRST_COLUMN_CLASS);
    });

    it("leaves out only the last body row of the last table", () => {
      const text = [
        "| Name | Note |",
        "| --- | --- |",
        "| **alpha** | one |",
        "| gamma |  |",
        "",
        "Between.",
        "",
        "| Name | Note |",
        "| --- | --- |",
        "| **alpha** | one |",
        "| **be",
      ].join("\n");
      const { container } = render(<AssistantMarkdown text={text} streaming />);
      const [first, last] = container.querySelectorAll("table");
      expect(first).not.toHaveClass(BOLD_FIRST_COLUMN_CLASS);
      expect(last).toHaveClass(BOLD_FIRST_COLUMN_CLASS);
    });

    it("counts every row of a table the reply has moved past", () => {
      const text = [
        "| Name | Note |",
        "| --- | --- |",
        "| **alpha** | one |",
        "| Total | two |",
        "",
        "And the text goes on",
      ].join("\n");
      const { container } = render(<AssistantMarkdown text={text} streaming />);
      expect(tableOf(container)).not.toHaveClass(BOLD_FIRST_COLUMN_CLASS);
    });
  });
});
