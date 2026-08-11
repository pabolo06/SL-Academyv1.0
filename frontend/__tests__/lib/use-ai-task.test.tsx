import { act, renderHook, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api/client';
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

it('aborts an in-flight status request when the session is revoked', async () => {
  const signalState: { signal?: AbortSignal } = {};
  mockGetManagerTask.mockImplementation((_taskId: string, signal: AbortSignal) => {
    signalState.signal = signal;
    return new Promise(() => undefined);
  });

  renderHook(() => useAiTask('task-1'));
  await waitFor(() => expect(mockGetManagerTask).toHaveBeenCalledTimes(1));

  act(() => {
    window.dispatchEvent(new Event('sl-academy:session-expired'));
  });

  expect(signalState.signal?.aborted).toBe(true);
});

it('stops polling at the maximum duration without starting another request', async () => {
  jest.useFakeTimers();
  mockGetManagerTask.mockResolvedValue({ task_id: 'task-1', status: 'PENDING' });

  const rendered = renderHook(() => useAiTask('task-1'));
  await act(async () => {
    await Promise.resolve();
  });

  await act(async () => {
    jest.advanceTimersByTime(120_000);
    await Promise.resolve();
  });

  const callsAtTimeout = mockGetManagerTask.mock.calls.length;
  expect(callsAtTimeout).toBeGreaterThan(0);
  expect(callsAtTimeout).toBeLessThanOrEqual(30);
  expect(rendered.result.current.isTimeout).toBe(true);
  expect(rendered.result.current.isLoading).toBe(false);
  await act(async () => {
    jest.advanceTimersByTime(30_000);
    await Promise.resolve();
  });
  expect(mockGetManagerTask).toHaveBeenCalledTimes(callsAtTimeout);
  rendered.unmount();
});

it('stops polling immediately when the task reaches a terminal success status', async () => {
  jest.useFakeTimers();
  mockGetManagerTask.mockResolvedValueOnce({
    task_id: 'task-1',
    status: 'SUCCESS',
    result: { summary: 'Resumo concluído' },
  });

  const rendered = renderHook(() => useAiTask<{ summary: string }>('task-1'));
  await act(async () => {
    await Promise.resolve();
  });

  expect(rendered.result.current.task).toMatchObject({
    task_id: 'task-1',
    status: 'SUCCESS',
    result: { summary: 'Resumo concluído' },
  });
  expect(rendered.result.current.isLoading).toBe(false);

  await act(async () => {
    jest.advanceTimersByTime(30_000);
    await Promise.resolve();
  });

  expect(mockGetManagerTask).toHaveBeenCalledTimes(1);
  rendered.unmount();
});

it('expõe erro recuperável do polling e encerra o estado de loading', async () => {
  const cause = new ApiError(503, 'AI_QUEUE_UNAVAILABLE');
  mockGetManagerTask.mockRejectedValueOnce(cause);

  const rendered = renderHook(() => useAiTask('task-1'));
  await waitFor(() => expect(rendered.result.current.isError).toBe(cause));

  expect(rendered.result.current.isLoading).toBe(false);
  expect(rendered.result.current.isTimeout).toBe(false);
  expect(rendered.result.current.canRetry).toBe(true);
});

it('does not poll after the component unmounts', async () => {
  jest.useFakeTimers();
  mockGetManagerTask.mockResolvedValue({ task_id: 'task-1', status: 'PENDING' });

  const rendered = renderHook(() => useAiTask('task-1'));
  await act(async () => {
    await Promise.resolve();
  });
  act(() => rendered.unmount());

  await act(async () => {
    jest.advanceTimersByTime(30_000);
    await Promise.resolve();
  });

  expect(mockGetManagerTask).toHaveBeenCalledTimes(1);
});
