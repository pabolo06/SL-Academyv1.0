import { aiApi } from '@/lib/api/ai';
import { fetchApi } from '@/lib/api/client';

jest.mock('@/lib/api/client', () => ({
  fetchApi: jest.fn(),
}));

const mockedFetchApi = jest.mocked(fetchApi);

beforeEach(() => {
  mockedFetchApi.mockReset();
  mockedFetchApi.mockResolvedValue({ task_id: 'task-1', status: 'queued' });
});

it('preserves a supplied idempotency key while using the secure fetch wrapper', async () => {
  const payload = { source_type: 'cockpit' as const, team_id: 'team-1' };

  await aiApi.suggestManagerIntervention(payload, 'ai-suggestion-key');

  expect(mockedFetchApi).toHaveBeenCalledWith(
    '/api/ai/manager/intervention-suggestions',
    expect.objectContaining({
      method: 'POST',
      headers: { 'Idempotency-Key': 'ai-suggestion-key' },
      body: JSON.stringify(payload),
    }),
  );
});

it('passes an abort signal to task status polling', async () => {
  const signal = new AbortController().signal;

  await aiApi.getManagerTask('task-1', signal);

  expect(mockedFetchApi).toHaveBeenCalledWith('/api/ai/task/task-1', { signal });
});
