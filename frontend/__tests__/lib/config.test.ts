import { API_URL } from '@/lib/config';

describe('lib/config', () => {
  it('keeps browser API requests on the frontend origin', () => {
    expect(API_URL).toBe('');
  });
});
