/**
 * Reads a stack, or lines of the server's log, from standard input and prints
 * it with the places in the source (`make resolve-stack`). Which maps are
 * missing goes to standard error. Node runs this file as is, so it and what it
 * imports hold only types Node can strip.
 */
import { text } from 'node:stream/consumers';
import { missingMapsAdvice } from './missingMapsAdvice.ts';
import { resolveStack } from './resolveStack.ts';
import { sourceMapsDir } from './sourceMapsDir.ts';

try {
  const mapsDir = sourceMapsDir();
  if (process.stdin.isTTY) {
    console.error('Paste a stack or a log line, then press Ctrl-D on a line of its own.');
  }
  const resolved = resolveStack(await text(process.stdin), mapsDir);
  process.stdout.write(resolved.text);
  for (const missing of resolved.missing) {
    console.error(`\n${missingMapsAdvice(missing, mapsDir)}`);
  }
} catch (error) {
  console.error(`resolve-stack: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
}
