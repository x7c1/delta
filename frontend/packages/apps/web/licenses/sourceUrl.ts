/**
 * A web address for the `repository` of a package manifest, which npm also
 * allows as a git URL or as `owner/repo` shorthand. Undefined for a form that
 * gives none, so that nothing but http(s) is ever linked.
 */
export function sourceUrl(repository: string | undefined): string | undefined {
  if (repository === undefined) {
    return undefined;
  }
  const url = repository
    .trim()
    .replace(/^git\+/, '')
    .replace(/^(?:ssh:\/\/)?git@([^:/]+)[:/]/, 'https://$1/')
    .replace(/^git:\/\//, 'https://')
    .replace(/^http:\/\/github\.com\//, 'https://github.com/')
    .replace(/^(?:github:)?([\w.-]+\/[\w.-]+)$/, 'https://github.com/$1')
    .replace(/\.git$/, '');
  return /^https?:\/\//.test(url) ? url : undefined;
}
