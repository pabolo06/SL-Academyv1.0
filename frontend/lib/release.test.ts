import { getReleaseHistory } from '@/lib/release';

describe('release visibility', () => {
  it('shows version 2.1.0 only to managers', () => {
    expect(getReleaseHistory('manager')[0]?.version).toBe('2.1.0');
    expect(getReleaseHistory('doctor').map((release) => release.version)).not.toContain('2.1.0');
    expect(getReleaseHistory('admin').map((release) => release.version)).not.toContain('2.1.0');
  });

  it('does not expose releases before the user role is known', () => {
    expect(getReleaseHistory(undefined)).toEqual([]);
  });
});
