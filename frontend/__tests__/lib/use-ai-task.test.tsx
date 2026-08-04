import { act, renderHook, waitFor } from '@testing-library/react';
import {
  MANAGER_AI_POLL_DELAYS_MS,
  useAiTask,
} from '@/lib/hooks/useManagerData';

const mockGetManagerTask = jest.fn();

jest.mock('@/lib/api', () => ({
  aiApi: {
    getManagerTask: (...args: unknown[]) => mockGetManagerTask(...args),
  },
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { role: 'manager', hospital_id: 'hospital-1', id: 'manager-1' },
  }),
}));

beforeEach(() => {
  jest.useRealTimers();
  jest.clearAllMocks();
});

it('uses the capped backoff sequence until the task becomes terminal', async () => {
  jest.useFakeTimers();
  mockGetManagerTask.mockResolvedValue({ task_id: 'task-1', status: 'PENDING' });

  renderHook(() => useAiTask('task-1'));
  await act(async () => {
    await Promise.resolve();
  });
  expect(mockGetManagerTask).toHaveBeenCalledTimes(1);

  for (const delay of MANAGER_AI_POLL_DELAYS_MS) {
    await act(async () => {
      jest.advanceTimersByTime(delay);
      await Promise.resolve();
    });
  }

  expect(mockGetManagerTask).toHaveBeenCalledTimes(MANAGER_AI_POLL_DELAYS_MS.length + 1);
});

it('aborts an in-flight status request when the hook unmounts', async () => {
  const signalState: { signal?: AbortSignal } = {};
  mockGetManagerTask.mockImplementation((_taskId: string, signal: AbortSignal) => {
    signalState.signal = signal;
    return new Promise(() => undefined);
  });

  const rendered = renderHook(() => useAiTask('task-1'));
  await waitFor(() => expect(mockGetManagerTask).toHaveBeenCalledTimes(1));
  act(() => rendered.unmount());

  expect(signalState.signal?.aborted).toBe(true);
});
