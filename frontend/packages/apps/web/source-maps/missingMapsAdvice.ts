import type { MissingMaps } from './resolveStack.ts';

/** The forms `page-build.ts` gives a build: a release, or a commit's. */
const RELEASE = /^v\d+\.\d+\.\d+[\w.-]*$/;
const LOCAL = /^v\d+\.\d+\.\d+[\w.-]*\+dev\.([\da-f]{7,40})$/;

/** In a commit without `make resolve-stack`, `make web-dist` succeeds but makes no maps. */
const OLDER_COMMIT = [
  'If make web-dist does not say that it moved source maps, that commit has no',
  'make resolve-stack yet. Make the maps by hand then, as "Reading a stack as source',
  'lines" in docs/guides/development/logging.md on main describes; the guide in that',
  'commit does not have the section.',
];

/** Which maps are missing from `mapsDir`, and how to make them. */
export function missingMapsAdvice({ build, files }: MissingMaps, mapsDir: string): string {
  return [
    `No source map in ${mapsDir} for:`,
    ...files.map((file) => `  ${file}`),
    ...howToMake(build),
  ].join('\n');
}

function howToMake(build: string | undefined): string[] {
  if (build === undefined) {
    return [
      'To make it, check out the commit the app was built from, which page_build in',
      'the log line names, and run there, with release for a released app and local',
      'for any other:',
      '  DELTA_BUILD_ORIGIN=<release|local> make web-dist',
      ...OLDER_COMMIT,
    ];
  }
  const sha = LOCAL.exec(build)?.[1];
  if (sha !== undefined) {
    return [
      `The page is a local build (${build}). To make it again:`,
      ...commands(sha, 'local'),
      'A build of a working tree with uncommitted changes cannot be made again.',
    ];
  }
  if (RELEASE.test(build)) {
    return [
      `The page is a release build (${build}). To make it again:`,
      ...commands(build, 'release'),
    ];
  }
  return [`The page's build (${build}) names no commit to make it from.`];
}

function commands(commit: string, origin: 'release' | 'local'): string[] {
  return [
    `  git checkout ${commit}`,
    '  (cd frontend && pnpm install --frozen-lockfile)',
    `  DELTA_BUILD_ORIGIN=${origin} make web-dist`,
    ...OLDER_COMMIT,
  ];
}
