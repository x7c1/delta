/**
 * The size, in KB of GitHub's `diskUsage`, from which a repository counts as
 * large: 500 MB. Cloning one takes long enough that the person starting a
 * session from it is told so before they wait.
 */
export const LARGE_REPOSITORY_KB = 500 * 1024;

const KB_PER_MB = 1024;
const KB_PER_GB = 1024 * 1024;

/**
 * `diskUsageKb` as a rounded size: GB to one decimal from 1 GB, whole MB
 * below it.
 */
export function roundedRepositorySize(diskUsageKb: number): string {
  if (diskUsageKb >= KB_PER_GB) {
    return `${(diskUsageKb / KB_PER_GB).toFixed(1)} GB`;
  }
  return `${Math.round(diskUsageKb / KB_PER_MB)} MB`;
}

/**
 * Says that the first setup of a large repository takes a while — shown near
 * the composer when starting a session needs a clone of a repository of
 * {@link LARGE_REPOSITORY_KB} or more. Renders nothing below that size. It is
 * the caller's to render it only when a clone will be needed; the notice knows
 * the size alone.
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
      This repository is large (about {roundedRepositorySize(diskUsageKb)}), so
      the first setup takes a while.
    </p>
  );
}
