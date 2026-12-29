/**
 * The size, in kilobytes, from which a repository counts as large.
 * GitHub reports a repository's size (`diskUsage`) in kilobytes.
 */
export const LARGE_REPOSITORY_KB = 500 * 1024;

const KB_PER_MB = 1024;
const KB_PER_GB = 1024 * 1024;

/**
 * A repository size for a sentence: whole megabytes below a gigabyte, and
 * gigabytes to one decimal from there ("730 MB", "1.8 GB").
 */
function formatSize(diskUsageKb: number): string {
  const megabytes = Math.round(diskUsageKb / KB_PER_MB);
  // Compared after rounding, so that just under a gigabyte, which rounds to
  // 1024 MB, is given as 1.0 GB.
  if (megabytes >= KB_PER_GB / KB_PER_MB) {
    return `${(diskUsageKb / KB_PER_GB).toFixed(1)} GB`;
  }
  return `${megabytes} MB`;
}

/**
 * The notice that a session about to start in a repository Delta has to clone
 * first will take a while to set up, because the repository is large. Renders
 * nothing below {@link LARGE_REPOSITORY_KB}.
 *
 * Whether a clone is needed at all is the caller's to decide: the notice only
 * knows the size.
 */
export function LargeRepositoryNotice({ diskUsageKb }: { diskUsageKb: number }) {
  if (diskUsageKb < LARGE_REPOSITORY_KB) {
    return null;
  }
  return (
    <p
      className="rounded-sm border border-info/30 bg-info/10 px-2 py-1 text-caption text-fg-muted"
      data-testid="large-repository-notice"
    >
      This repository is large (about {formatSize(diskUsageKb)}), so the first
      setup takes a while.
    </p>
  );
}
