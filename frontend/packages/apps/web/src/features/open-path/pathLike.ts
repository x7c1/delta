/**
 * Whether inline code reads as a path worth asking the server about. Generous,
 * since the server says whether anything is there: absolute or under the home
 * directory, or one word with a slash or an extension in it. Only a URL, and
 * anything of more than one line, is ruled out.
 */
export function isPathLike(text: string): boolean {
  if (text.includes('\n') || text.includes('://')) {
    return false;
  }
  return /^(\/|~\/)./.test(text) || (/^\S+$/.test(text) && /\/.|\.\w/.test(text));
}
