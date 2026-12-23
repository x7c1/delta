/**
 * The how-to-apply appendices of the Apache-2.0 and GPL-3.0 texts, which tell
 * the reader to fill in a template and so hold placeholders by design. Only
 * the appendix itself is matched, up to its last words: a file may go on with
 * other licences after it.
 */
const HOW_TO_APPLY_APPENDICES = [
  /APPENDIX: How to apply the Apache License[\s\S]*?limitations\s+under\s+the\s+License\./gi,
  /How to Apply These Terms to Your New Programs[\s\S]*?why-not-lgpl\.html/gi,
];

/** What a licence template leaves for the author to fill in. */
const PLACEHOLDER =
  /<(?:years?|yyyy|owner|copyright holders?|copyright owner|name of (?:author|copyright owner)|organization)>|[[{](?:years?|yyyy|owner|full ?name|copyright holders?|name of (?:author|copyright owner))[\]}]/i;

/** The first unfilled placeholder in a licence text, if it has one. */
export function findPlaceholder(text: string): string | undefined {
  const notice = HOW_TO_APPLY_APPENDICES.reduce(
    (rest, appendix) => rest.replace(appendix, ''),
    text,
  );
  return PLACEHOLDER.exec(notice)?.[0];
}
