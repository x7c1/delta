import { describe, expect, it } from 'vitest';
import { pageBuild, workspaceVersion } from './page-build';

describe('pageBuild', () => {
  it('has the forms the server gives its own version', () => {
    expect(pageBuild('release', () => 'a1b2c3d')).toMatch(/^v\d+\.\d+\.\d+$/);
    for (const origin of [undefined, '', 'local']) {
      expect(pageBuild(origin, () => 'a1b2c3d')).toMatch(/^v\d+\.\d+\.\d+\+dev\.a1b2c3d$/);
    }
  });

  it('reads the version of the workspace, not of another section', () => {
    const toml =
      '[workspace.dependencies]\nserde = "1"\n[workspace.package]\nedition = "2021"\nversion = "1.2.3"\n[profile.dev]\nversion = "9"\n';
    expect(workspaceVersion(toml)).toBe('1.2.3');
    expect(() => workspaceVersion('[package]\nversion = "1.0.0"\n')).toThrow(/no version/);
  });
});
