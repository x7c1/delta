/**
 * The Web Worker ELK runs in (see `defaultEngine` in `layout.ts`): elkjs's
 * worker build answers the layout requests `layout.ts` posts to it. The build
 * emits this file, with ELK in it, as a chunk of its own.
 */
import 'elkjs/lib/elk-worker.min.js';
