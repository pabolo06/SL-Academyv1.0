/**
 * Testes do Painel de Escala IA (/manager/rostering)
 *
 * Cobre:
 * 1. Ausência de fluxo médico (MyScheduleTable, SwapRequestForm, abas pessoais)
 * 2. Garantia de read-only (sem chamadas a APIs mutantes)
 * 3. Isolamento de falha do chat (métricas, alertas, grade e CTAs permanecem)
 * 4. Grade calcula 21 pares únicos dia/turno (via schedule-utils, testado em unit)
 */

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import RosteringPage from '@/app/manager/rostering/page';
import type { Schedule, ScheduleSlot } from '@/types';

// ─── Mocks ───────────────────────────────────────────────────────────────────

// Mock DashboardLayout para evitar ProtectedRoute, Sidebar, Header e supabase
jest.mock('@/components/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="dashboard-layout">{children}</div>
  ),
}));

/**
 * Mocks dos componentes de fluxo médico com data-testid únicos.
 *
 * Esses mocks garantem que, SE qualquer um dos componentes for importado e
 * renderizado na página /manager/rostering, um elemento identificável
 * aparecerá no DOM — e os testes de ausência detectarão a regressão.
 *
 * Sem esses mocks, os componentes renderizariam suas próprias UIs (sem o
 * texto literal do nome), tornando as verificações de ausência inúteis.
 */
jest.mock('@/components/rostering/MyScheduleTable', () => ({
  MyScheduleTable: () => (
    <div data-testid="medical-component-MyScheduleTable">MyScheduleTable rendered</div>
  ),
}));

jest.mock('@/components/rostering/SwapRequestForm', () => ({
  SwapRequestForm: () => (
    <div data-testid="medical-component-SwapRequestForm">SwapRequestForm rendered</div>
  ),
}));

jest.mock('@/components/rostering/SwapHistoryTable', () => ({
  SwapHistoryTable: () => (
    <div data-testid="medical-component-SwapHistoryTable">SwapHistoryTable rendered</div>
  ),
}));

// Mock da camada de API para controlar chamadas e respostas
jest.mock('@/lib/api', () => ({
  scheduleApi: {
    getSchedule: jest.fn(),
    addSlot: jest.fn(),
    removeSlot: jest.fn(),
    publishSchedule: jest.fn(),
  },
  shiftSwapApi: {
    getPending: jest.fn(),
    approve: jest.fn(),
    reject: jest.fn(),
    batchConstraints: jest.fn(),
  },
  rosteringApi: {
    chat: jest.fn(),
  },
  shiftsApi: {
    listShifts: jest.fn(),
  },
}));

// ─── Imports pós-mock ─────────────────────────────────────────────────────────

import { scheduleApi, shiftSwapApi, rosteringApi, shiftsApi } from '@/lib/api';

// ─── Fixtures ────────────────────────────────────────────────────────────────

const mockSlot: ScheduleSlot = {
  id: 'slot-1',
  scheduleId: 'schedule-1',
  doctorId: 'doctor-1',
  teamId: 'team-1',
  doctorEmail: 'doc@hospital.com',
  slotDate: '2025-01-06',
  shiftType: 'morning',
  isUnclassified: false,
  shift: 'morning',
  createdAt: '2025-01-01T00:00:00.000Z',
};

const mockSchedule: Schedule = {
  id: 'schedule-1',
  hospitalId: 'hospital-1',
  weekStart: '2025-01-06',
  status: 'draft',
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
  slots: [mockSlot],
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Configura cenário de carregamento bem-sucedido */
function setupSuccessfulLoad() {
  (scheduleApi.getSchedule as jest.Mock).mockResolvedValue(mockSchedule);
  (shiftSwapApi.getPending as jest.Mock).mockResolvedValue([]);
}

/** Configura cenário onde o carregamento nunca termina (estado de skeleton) */
function setupPendingLoad() {
  (scheduleApi.getSchedule as jest.Mock).mockReturnValue(new Promise(() => {}));
  (shiftSwapApi.getPending as jest.Mock).mockReturnValue(new Promise(() => {}));
}

/** Aguarda até que os cartões de métricas sejam exibidos (fim do carregamento) */
async function waitForMetricsToLoad() {
  await waitFor(() => {
    expect(screen.getByText('Total de plantões')).toBeInTheDocument();
  });
}

// ─── Setup global ─────────────────────────────────────────────────────────────

beforeEach(() => {
  jest.clearAllMocks();
  // Default: no configured shifts, so the panel falls back to the three defaults.
  (shiftsApi.listShifts as jest.Mock).mockResolvedValue([]);
});

// ─── 1. Ausência de fluxo médico ─────────────────────────────────────────────

describe('RosteringPage — ausência de fluxo médico', () => {
  beforeEach(setupPendingLoad);

  it('renderiza o título "Painel de Escala IA"', () => {
    render(<RosteringPage />);
    // O h1 deve ser visível mesmo durante o carregamento inicial
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('Painel de Escala IA');
  });

  it('não renderiza aba "Meus Plantões"', () => {
    render(<RosteringPage />);
    expect(screen.queryByText('Meus Plantões')).not.toBeInTheDocument();
  });

  it('não renderiza aba "Solicitar Troca"', () => {
    render(<RosteringPage />);
    expect(screen.queryByText('Solicitar Troca')).not.toBeInTheDocument();
  });

  it('não renderiza aba "Histórico"', () => {
    render(<RosteringPage />);
    expect(screen.queryByText('Histórico')).not.toBeInTheDocument();
  });

  it('não renderiza o componente MyScheduleTable (verificado via data-testid do mock)', () => {
    render(<RosteringPage />);
    // O mock de MyScheduleTable renderiza data-testid="medical-component-MyScheduleTable".
    // Se o componente fosse incluído na página, este seletor retornaria um elemento.
    expect(screen.queryByTestId('medical-component-MyScheduleTable')).not.toBeInTheDocument();
  });

  it('não renderiza o componente SwapRequestForm (verificado via data-testid do mock)', () => {
    render(<RosteringPage />);
    // O mock de SwapRequestForm renderiza data-testid="medical-component-SwapRequestForm".
    expect(screen.queryByTestId('medical-component-SwapRequestForm')).not.toBeInTheDocument();
  });

  it('não renderiza o componente SwapHistoryTable (verificado via data-testid do mock)', () => {
    render(<RosteringPage />);
    // O mock de SwapHistoryTable renderiza data-testid="medical-component-SwapHistoryTable".
    expect(screen.queryByTestId('medical-component-SwapHistoryTable')).not.toBeInTheDocument();
  });

  it('exibe o CTA "Abrir Escala Operacional" apontando para /manager/schedule', () => {
    render(<RosteringPage />);
    const link = screen.getByRole('link', { name: /Abrir Escala Operacional/i });
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute('href', '/manager/schedule');
  });
});

// ─── 2. Garantia de read-only (sem APIs mutantes) ────────────────────────────

describe('RosteringPage — garantia de read-only', () => {
  beforeEach(() => {
    setupSuccessfulLoad();
    (rosteringApi.chat as jest.Mock).mockResolvedValue({ reply: 'OK', tool_calls_made: [], swap_created: false });
  });

  it('não chama scheduleApi.addSlot', async () => {
    render(<RosteringPage />);
    await waitForMetricsToLoad();
    expect(scheduleApi.addSlot).not.toHaveBeenCalled();
  });

  it('não chama scheduleApi.removeSlot', async () => {
    render(<RosteringPage />);
    await waitForMetricsToLoad();
    expect(scheduleApi.removeSlot).not.toHaveBeenCalled();
  });

  it('não chama scheduleApi.publishSchedule', async () => {
    render(<RosteringPage />);
    await waitForMetricsToLoad();
    expect(scheduleApi.publishSchedule).not.toHaveBeenCalled();
  });

  it('não chama shiftSwapApi.approve', async () => {
    render(<RosteringPage />);
    await waitForMetricsToLoad();
    expect(shiftSwapApi.approve).not.toHaveBeenCalled();
  });

  it('não chama shiftSwapApi.reject', async () => {
    render(<RosteringPage />);
    await waitForMetricsToLoad();
    expect(shiftSwapApi.reject).not.toHaveBeenCalled();
  });

  it('não chama APIs mutantes mesmo após interação com o chat', async () => {
    render(<RosteringPage />);
    await waitForMetricsToLoad();

    // Interage com o chat (única ação disponível para o usuário na página)
    const input = screen.getByPlaceholderText('Pergunte sobre a escala desta semana');
    fireEvent.change(input, { target: { value: 'Alguma pergunta operacional?' } });
    fireEvent.click(screen.getByRole('button', { name: /Enviar/i }));

    await waitFor(() => {
      expect(rosteringApi.chat).toHaveBeenCalledTimes(1);
    });

    // Confirmação: nenhuma API mutante foi chamada
    expect(scheduleApi.addSlot).not.toHaveBeenCalled();
    expect(scheduleApi.removeSlot).not.toHaveBeenCalled();
    expect(scheduleApi.publishSchedule).not.toHaveBeenCalled();
    expect(shiftSwapApi.approve).not.toHaveBeenCalled();
    expect(shiftSwapApi.reject).not.toHaveBeenCalled();
  });
});

// ─── 3. Isolamento de falha do chat ──────────────────────────────────────────

describe('RosteringPage — isolamento de falha do chat de IA', () => {
  beforeEach(() => {
    setupSuccessfulLoad();
    (rosteringApi.chat as jest.Mock).mockRejectedValue(new Error('Network error'));
  });

  /** Utilitário: aguarda carregamento e submete uma mensagem de chat que vai falhar */
  async function submitChatAndWaitForError() {
    render(<RosteringPage />);
    await waitForMetricsToLoad();

    const input = screen.getByPlaceholderText('Pergunte sobre a escala desta semana');
    fireEvent.change(input, { target: { value: 'Qual a cobertura da semana?' } });
    fireEvent.click(screen.getByRole('button', { name: /Enviar/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Não foi possível obter resposta da IA/i)
      ).toBeInTheDocument();
    });
  }

  it('exibe mensagem de erro no bloco de IA quando chat falha', async () => {
    await submitChatAndWaitForError();
    expect(
      screen.getByText(/Não foi possível obter resposta da IA/i)
    ).toBeInTheDocument();
  });

  it('CTA "Abrir Escala Operacional" permanece visível após falha do chat', async () => {
    await submitChatAndWaitForError();
    expect(
      screen.getByRole('link', { name: /Abrir Escala Operacional/i })
    ).toBeInTheDocument();
  });

  it('métrica "Total de plantões" permanece visível após falha do chat', async () => {
    await submitChatAndWaitForError();
    expect(screen.getByText('Total de plantões')).toBeInTheDocument();
  });

  it('métrica "Médicos distintos" permanece visível após falha do chat', async () => {
    await submitChatAndWaitForError();
    expect(screen.getByText('Médicos distintos')).toBeInTheDocument();
  });

  it('métrica "Status da escala" permanece visível após falha do chat', async () => {
    await submitChatAndWaitForError();
    expect(screen.getByText('Status da escala')).toBeInTheDocument();
  });

  it('métrica "Trocas pendentes" permanece visível após falha do chat', async () => {
    await submitChatAndWaitForError();
    expect(screen.getByText('Trocas pendentes')).toBeInTheDocument();
  });

  it('painel "Pendências operacionais" permanece visível após falha do chat', async () => {
    await submitChatAndWaitForError();
    expect(screen.getByText('Pendências operacionais')).toBeInTheDocument();
  });

  it('seção "Grade semanal" permanece visível após falha do chat', async () => {
    await submitChatAndWaitForError();
    expect(screen.getByText('Grade semanal')).toBeInTheDocument();
  });

  it('erro de IA não remove ou substitui o bloco "Assistente de escala"', async () => {
    await submitChatAndWaitForError();
    // O título do AiPanel deve continuar visível
    expect(screen.getByText('Assistente de escala')).toBeInTheDocument();
  });
});

// ─── 4. Cálculo de cobertura semanal (via schedule-utils) ────────────────────

describe('RosteringPage — grade semanal exibe células corretamente', () => {
  beforeEach(() => {
    // Escala com um único slot: apenas morning de 2025-01-06 está coberto
    (scheduleApi.getSchedule as jest.Mock).mockResolvedValue(mockSchedule);
    (shiftSwapApi.getPending as jest.Mock).mockResolvedValue([]);
  });

  it('renderiza o heading "Grade semanal" após carregamento', async () => {
    render(<RosteringPage />);
    await waitFor(() => {
      expect(screen.getByText('Grade semanal')).toBeInTheDocument();
    });
  });

  it('exibe "Sem cobertura" para células sem slot na grade', async () => {
    render(<RosteringPage />);
    await waitFor(() => {
      expect(screen.getByText('Grade semanal')).toBeInTheDocument();
    });
    // Com apenas 1 slot de 21 possíveis, haverá múltiplas células "Sem cobertura"
    const uncoveredCells = screen.getAllByText('Sem cobertura');
    expect(uncoveredCells.length).toBeGreaterThan(0);
  });
});

// ─── Turnos configurados pelo hospital ───────────────────────────────────────

describe('RosteringPage — turnos configurados', () => {
  const shift = (key: string, label: string, position: number, isActive = true) => ({
    id: `shift-${key}`,
    key,
    label,
    startTime: '07:00',
    endTime: '13:00',
    color: 'amber',
    position,
    isActive,
  });

  beforeEach(setupSuccessfulLoad);

  it('desenha a grade com os turnos ativos do hospital, na ordem configurada', async () => {
    (shiftsApi.listShifts as jest.Mock).mockResolvedValue([
      shift('night', 'Noite', 3),
      shift('morning', 'Manhã', 0),
      shift('cinderela', 'Cinderela', 2),
      shift('afternoon', 'Tarde', 1),
      shift('extra', 'Extra desativado', 4, false),
    ]);

    render(<RosteringPage />);
    await waitForMetricsToLoad();
    await waitFor(() => expect(screen.getAllByText('Cinderela').length).toBeGreaterThan(0));

    expect(screen.queryByText('Extra desativado')).not.toBeInTheDocument();
    const text = document.body.textContent ?? '';
    const positions = ['Manhã', 'Tarde', 'Cinderela', 'Noite'].map((label) => text.indexOf(label));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('volta aos três turnos padrão quando os turnos não carregam', async () => {
    (shiftsApi.listShifts as jest.Mock).mockRejectedValue(new Error('offline'));

    render(<RosteringPage />);
    await waitForMetricsToLoad();

    expect(screen.getAllByText('Manhã').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Noite').length).toBeGreaterThan(0);
    expect(screen.queryByText('Cinderela')).not.toBeInTheDocument();
  });
});
