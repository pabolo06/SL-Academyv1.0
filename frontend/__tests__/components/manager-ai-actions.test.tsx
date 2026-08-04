import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ApiError } from '@/lib/api/client';
import { ManagerAiActions } from '@/components/manager/ManagerAiActions';

const mockSuggestManagerIntervention = jest.fn();
const mockSummarizeManagerPatterns = jest.fn();
const mockUseAiTask = jest.fn();

jest.mock('@/lib/api', () => ({
  aiApi: {
    suggestManagerIntervention: (...args: unknown[]) => mockSuggestManagerIntervention(...args),
    summarizeManagerPatterns: (...args: unknown[]) => mockSummarizeManagerPatterns(...args),
  },
}));

jest.mock('@/lib/hooks/useManagerData', () => ({
  isRetryableManagerAiError: (error: unknown) =>
    error instanceof ApiError && [404, 408, 429, 503].includes(error.status),
  useAiTask: (...args: unknown[]) => mockUseAiTask(...args),
}));

const suggestionRequest = {
  source_type: 'cockpit' as const,
  team_id: 'team-1',
};

const summaryRequest = {
  source_type: 'cockpit' as const,
  team_id: 'team-1',
};

function idleTask() {
  return {
    task: null,
    isLoading: false,
    isError: null,
    isTimeout: false,
    canRetry: false,
    refresh: jest.fn(),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSuggestManagerIntervention.mockResolvedValue({ task_id: 'task-1', status: 'queued' });
  mockSummarizeManagerPatterns.mockResolvedValue({ task_id: 'task-2', status: 'queued' });
  mockUseAiTask.mockImplementation(() => idleTask());
});

describe('ManagerAiActions', () => {
  it('shows queued immediately and keeps the other control available', async () => {
    let resolveRequest: (value: { task_id: string; status: 'queued' }) => void = () => undefined;
    mockSuggestManagerIntervention.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRequest = resolve;
      }),
    );

    render(
      <ManagerAiActions
        suggestionRequest={suggestionRequest}
        summaryRequest={summaryRequest}
      />,
    );

    const suggestionButton = screen.getByRole('button', { name: /sugerir intervenção/i });
    const summaryButton = screen.getByRole('button', { name: /resumir padrões/i });
    fireEvent.click(suggestionButton);

    expect(suggestionButton).toBeDisabled();
    expect(summaryButton).not.toBeDisabled();
    resolveRequest({ task_id: 'task-1', status: 'queued' });

    expect(await screen.findByText(/Sugestão: queued/i)).toBeInTheDocument();
  });

  it('opens a non-empty suggestion and shows an empty result without invoking the callback', async () => {
    const onSuggestionReady = jest.fn();
    mockUseAiTask.mockImplementation((taskId: string | null) => {
      if (!taskId) return idleTask();
      return {
        ...idleTask(),
        task: {
          task_id: taskId,
          status: 'SUCCESS' as const,
          result: { title: '', description: '', team_id: 'team-1', origin_type: 'ai_suggestion', factors_used: [] },
        },
      };
    });

    render(
      <ManagerAiActions
        suggestionRequest={suggestionRequest}
        onSuggestionReady={onSuggestionReady}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /sugerir intervenção/i }));

    expect(await screen.findByText('Nenhum resultado disponível')).toBeInTheDocument();
    expect(onSuggestionReady).not.toHaveBeenCalled();
  });

  it('shows the status error and retries a recoverable polling failure', async () => {
    const refresh = jest.fn();
    mockUseAiTask.mockImplementation((taskId: string | null) => {
      if (!taskId) return idleTask();
      return {
        ...idleTask(),
        isError: new ApiError(429, 'Too many requests'),
        canRetry: true,
        refresh,
      };
    });

    render(<ManagerAiActions suggestionRequest={suggestionRequest} />);
    fireEvent.click(screen.getByRole('button', { name: /sugerir intervenção/i }));

    expect(await screen.findByText('Não foi possível obter o status da sugestão.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps both required controls visible in the narrow layout', () => {
    render(
      <ManagerAiActions
        suggestionRequest={suggestionRequest}
        summaryRequest={summaryRequest}
      />,
    );

    expect(screen.getByRole('button', { name: /sugerir intervenção/i })).toHaveClass('w-full');
    expect(screen.getByRole('button', { name: /resumir padrões/i })).toHaveClass('w-full');
  });
});
