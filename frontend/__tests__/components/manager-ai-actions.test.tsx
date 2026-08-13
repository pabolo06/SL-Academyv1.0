import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api/client';
import { ManagerAiActions } from '@/components/manager/ManagerAiActions';

const mockSuggestManagerIntervention = jest.fn();
const mockSummarizeManagerPatterns = jest.fn();
const mockUseAiTask = jest.fn();
const mockUseAuth = jest.fn();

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

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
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
  mockUseAuth.mockReturnValue({ user: { id: 'manager-1', role: 'manager' } });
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

  it('forwards an explicit idempotency key to the suggestion request', async () => {
    render(
      <ManagerAiActions
        suggestionRequest={suggestionRequest}
        idempotencyKey="manager-ai-retry-1"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /sugerir intervenção/i }));

    await waitFor(() => expect(mockSuggestManagerIntervention).toHaveBeenCalledTimes(1));
    expect(mockSuggestManagerIntervention).toHaveBeenCalledWith(
      suggestionRequest,
      'manager-ai-retry-1',
    );
  });

  it('forwards a non-empty suggestion to the manager chat', async () => {
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent');
    mockUseAiTask.mockImplementation((taskId: string | null) => {
      if (!taskId) return idleTask();
      return {
        ...idleTask(),
        task: {
          task_id: taskId,
          status: 'SUCCESS' as const,
          result: {
            title: 'Reforço educacional',
            description: 'Revisar os pontos críticos com a equipe.',
            team_id: 'team-1',
            origin_type: 'ai_suggestion',
            factors_used: [],
          },
        },
      };
    });

    render(<ManagerAiActions suggestionRequest={suggestionRequest} />);
    fireEvent.click(screen.getByRole('button', { name: /sugerir intervenção/i }));

    await waitFor(() =>
      expect(dispatchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'sl-academy:manager-ai-chat' }),
      ),
    );
    dispatchSpy.mockRestore();
  });

  it('shows an empty suggestion without forwarding it to the chat', async () => {
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent');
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

    render(<ManagerAiActions suggestionRequest={suggestionRequest} />);
    fireEvent.click(screen.getByRole('button', { name: /sugerir intervenção/i }));

    expect(await screen.findByText('Nenhum resultado disponível')).toBeInTheDocument();
    expect(dispatchSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sl-academy:manager-ai-chat' }),
    );
    dispatchSpy.mockRestore();
  });

  it('shows an empty state when a pattern summary has no content', async () => {
    mockUseAiTask.mockImplementation((taskId: string | null) => {
      if (!taskId) return idleTask();
      return {
        ...idleTask(),
        task: {
          task_id: taskId,
          status: 'SUCCESS' as const,
          result: { summary: '', factors_used: [] },
        },
      };
    });

    render(<ManagerAiActions summaryRequest={summaryRequest} />);
    fireEvent.click(screen.getByRole('button', { name: /resumir padrões/i }));

    expect(await screen.findByText('Nenhum resultado disponível')).toBeInTheDocument();
  });

  it('renders a non-empty pattern summary only after polling reports success', async () => {
    mockUseAiTask.mockImplementation((taskId: string | null) => {
      if (!taskId) return idleTask();
      return {
        ...idleTask(),
        task: {
          task_id: taskId,
          status: 'SUCCESS' as const,
          result: { summary: 'Concentração de dúvidas na trilha inicial', factors_used: ['doubt'] },
        },
      };
    });

    render(<ManagerAiActions summaryRequest={summaryRequest} />);
    fireEvent.click(screen.getByRole('button', { name: /resumir padrões/i }));

    expect(await screen.findByText('Concentração de dúvidas na trilha inicial')).toBeInTheDocument();
    expect(screen.queryByText('Nenhum resultado disponível')).not.toBeInTheDocument();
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

  it('shows a terminal task failure without exposing a success result', async () => {
    mockUseAiTask.mockImplementation((taskId: string | null) => {
      if (!taskId) return idleTask();
      return {
        ...idleTask(),
        task: {
          task_id: taskId,
          status: 'FAILURE' as const,
          error: 'AI_QUEUE_UNAVAILABLE',
        },
      };
    });

    render(<ManagerAiActions suggestionRequest={suggestionRequest} />);
    fireEvent.click(screen.getByRole('button', { name: /sugerir intervenção/i }));

    expect(await screen.findByText('AI_QUEUE_UNAVAILABLE')).toBeInTheDocument();
    expect(screen.queryByText(/Sugestão: SUCCESS/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Nenhum resultado disponível')).not.toBeInTheDocument();
  });

  it('does not show a queued status when the enqueue request fails', async () => {
    mockSuggestManagerIntervention.mockRejectedValueOnce(new ApiError(503, 'Queue unavailable'));
    render(<ManagerAiActions suggestionRequest={suggestionRequest} />);

    fireEvent.click(screen.getByRole('button', { name: /sugerir intervenção/i }));

    expect(await screen.findByText('Queue unavailable')).toBeInTheDocument();
    expect(screen.queryByText(/Sugestão: queued/i)).not.toBeInTheDocument();
  });

  it('exibe timeout de polling sem converter a tarefa em sucesso', async () => {
    mockUseAiTask.mockImplementation((taskId: string | null) => ({
      ...idleTask(),
      isTimeout: Boolean(taskId),
    }));
    render(<ManagerAiActions suggestionRequest={suggestionRequest} />);

    fireEvent.click(screen.getByRole('button', { name: /sugerir intervenção/i }));

    expect(await screen.findByText('A consulta de status da sugestão excedeu o tempo limite.'))
      .toBeInTheDocument();
    expect(screen.queryByText(/Sugestão: SUCCESS/i)).not.toBeInTheDocument();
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

  it('does not render controls for doctors', () => {
    mockUseAuth.mockReturnValue({ user: { id: 'doctor-1', role: 'doctor' } });

    render(
      <ManagerAiActions
        suggestionRequest={suggestionRequest}
        summaryRequest={summaryRequest}
      />,
    );

    expect(screen.queryByRole('button', { name: /sugerir intervenção/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /resumir padrões/i })).not.toBeInTheDocument();
  });
});
