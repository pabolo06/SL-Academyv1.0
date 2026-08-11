import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import KanbanBoard from '@/components/KanbanBoard';
import { scheduleApi } from '@/lib/api';
import type { Doctor, HospitalTeamListItem, Schedule, ScheduleSlot } from '@/types';

let mockDragEndEvent: unknown;

jest.mock('@dnd-kit/core', () => ({
  DndContext: ({
    children,
    onDragEnd,
  }: {
    children: React.ReactNode;
    onDragEnd: (event: unknown) => void;
  }) => (
    <>
      <button type="button" onClick={() => onDragEnd(mockDragEndEvent)}>
        Simular drop
      </button>
      {children}
    </>
  ),
  DragOverlay: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PointerSensor: function PointerSensor() {},
  useSensor: jest.fn(() => ({})),
  useSensors: jest.fn((...sensors) => sensors),
  useDraggable: jest.fn(() => ({
    attributes: {},
    listeners: {},
    setNodeRef: jest.fn(),
    isDragging: false,
  })),
  useDroppable: jest.fn(() => ({
    setNodeRef: jest.fn(),
  })),
}));

jest.mock('@/lib/api', () => ({
  scheduleApi: {
    addSlot: jest.fn(),
    updateSlot: jest.fn(),
    classifySlotTeam: jest.fn(),
    removeSlot: jest.fn(),
  },
}));

const doctors: Doctor[] = [
  { id: 'doctor-1', fullName: 'Dra. Ana Lima' },
  { id: 'doctor-2', fullName: 'Dr. Bruno Luz' },
];

function makeTeam(
  id: string,
  name: string,
  doctorIds: string[] = ['doctor-1']
): HospitalTeamListItem {
  return {
    id,
    name,
    sectorId: 'sector-1',
    sectorName: 'UTI',
    description: null,
    isActive: true,
    activeDoctorsCount: doctorIds.length,
    members: doctorIds.map((doctorId, index) => ({
      assignmentId: `${id}-assignment-${index}`,
      doctorId,
      doctorName: doctors.find((doctor) => doctor.id === doctorId)?.fullName ?? 'Médico',
      role: 'member',
      isPrimary: true,
      startedAt: '2026-07-01T00:00:00Z',
    })),
  };
}

const existingSlot: ScheduleSlot = {
  id: 'slot-1',
  scheduleId: 'schedule-1',
  doctorId: 'doctor-2',
  teamId: 'team-1',
  teamName: 'Equipe Azul',
  sectorId: 'sector-1',
  sectorName: 'UTI',
  shiftType: 'morning',
  shift: 'morning',
  isUnclassified: false,
  doctorEmail: '',
  slotDate: '2026-07-27',
  notes: 'Cobertura',
  createdAt: '2026-07-20T00:00:00Z',
};

const schedule: Schedule = {
  id: 'schedule-1',
  hospitalId: 'hospital-1',
  weekStart: '2026-07-27',
  status: 'draft',
  createdAt: '2026-07-20T00:00:00Z',
  updatedAt: '2026-07-20T00:00:00Z',
  slots: [existingSlot],
};

const mockedScheduleApi = jest.mocked(scheduleApi);

function renderBoard({
  teams = [makeTeam('team-1', 'Equipe Azul')],
  currentSchedule = schedule,
}: {
  teams?: HospitalTeamListItem[];
  currentSchedule?: Schedule;
} = {}) {
  const callbacks = {
    onSlotAdded: jest.fn(),
    onSlotRemoved: jest.fn(),
    onSlotsChanged: jest.fn(),
  };

  render(
    <KanbanBoard
      schedule={currentSchedule}
      initialDoctors={doctors}
      teams={teams}
      weekStart={new Date(2026, 6, 27)}
      onPreviousWeek={jest.fn()}
      onNextWeek={jest.fn()}
      {...callbacks}
    />
  );

  return callbacks;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockDragEndEvent = undefined;
});

describe('KanbanBoard híbrido', () => {
  it('mantém instruções de arrastar no desktop e seleção no mobile', () => {
    renderBoard();

    expect(
      screen.getByText('Arraste médicos para criar plantões ou mova os cartões entre dia e turno.')
    ).toBeInTheDocument();
    expect(
      screen.getByText('No celular, escolha o dia e o turno e toque em novo plantão.')
    ).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: 'Novo plantão' })[0]);

    expect(screen.getByText('Novo plantão', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByLabelText('Médico')).toHaveValue('');
    expect(screen.getByLabelText('Equipe')).toHaveValue('');
  });

  it('cria diretamente pelo drop quando há uma única equipe ativa', async () => {
    const newSlot = {
      ...existingSlot,
      id: 'slot-2',
      doctorId: 'doctor-1',
      slotDate: '2026-07-28',
      shiftType: 'afternoon' as const,
      shift: 'afternoon' as const,
    };
    mockedScheduleApi.addSlot.mockResolvedValue(newSlot);
    const callbacks = renderBoard();
    mockDragEndEvent = {
      active: {
        data: {
          current: {
            type: 'doctor',
            doctorId: 'doctor-1',
            doctorName: 'Dra. Ana Lima',
          },
        },
      },
      over: {
        data: {
          current: {
            slotDate: '2026-07-28',
            shiftType: 'afternoon',
          },
        },
      },
    };

    fireEvent.click(screen.getByRole('button', { name: 'Simular drop' }));

    await waitFor(() => {
      expect(mockedScheduleApi.addSlot).toHaveBeenCalledWith('schedule-1', {
        doctorId: 'doctor-1',
        teamId: 'team-1',
        slotDate: '2026-07-28',
        shiftType: 'afternoon',
        notes: '',
      });
      expect(callbacks.onSlotAdded).toHaveBeenCalledWith(newSlot);
    });
  });

  it('pede somente a equipe quando o médico pertence a mais de uma equipe visível', () => {
    renderBoard({
      teams: [
        makeTeam('team-1', 'Equipe Azul'),
        makeTeam('team-2', 'Equipe Verde'),
      ],
    });
    mockDragEndEvent = {
      active: {
        data: {
          current: {
            type: 'doctor',
            doctorId: 'doctor-1',
            doctorName: 'Dra. Ana Lima',
          },
        },
      },
      over: {
        data: {
          current: {
            slotDate: '2026-07-29',
            shiftType: 'night',
          },
        },
      },
    };

    fireEvent.click(screen.getByRole('button', { name: 'Simular drop' }));

    expect(mockedScheduleApi.addSlot).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Médico')).toHaveValue('doctor-1');
    expect(screen.getByLabelText('Equipe')).toHaveValue('');
    expect(screen.getByText('2026-07-29 · Noite')).toBeInTheDocument();
  });

  it('move um plantão mantendo médico, equipe e notas', async () => {
    const movedSlot = {
      ...existingSlot,
      slotDate: '2026-07-30',
      shiftType: 'night' as const,
      shift: 'night' as const,
    };
    mockedScheduleApi.updateSlot.mockResolvedValue(movedSlot);
    const callbacks = renderBoard();
    mockDragEndEvent = {
      active: {
        data: {
          current: {
            type: 'slot',
            doctorId: 'doctor-2',
            doctorName: 'Dr. Bruno Luz',
            slotId: 'slot-1',
          },
        },
      },
      over: {
        data: {
          current: {
            slotDate: '2026-07-30',
            shiftType: 'night',
          },
        },
      },
    };

    fireEvent.click(screen.getByRole('button', { name: 'Simular drop' }));

    await waitFor(() => {
      expect(mockedScheduleApi.updateSlot).toHaveBeenCalledWith('slot-1', {
        doctorId: 'doctor-2',
        teamId: 'team-1',
        slotDate: '2026-07-30',
        shiftType: 'night',
        notes: 'Cobertura',
      });
      expect(callbacks.onSlotsChanged).toHaveBeenCalledWith([movedSlot]);
    });
  });

  it('permite alterar manualmente a data e o turno de um plantão', async () => {
    const updatedSlot = {
      ...existingSlot,
      slotDate: '2026-07-31',
      shiftType: 'afternoon' as const,
      shift: 'afternoon' as const,
    };
    mockedScheduleApi.updateSlot.mockResolvedValue(updatedSlot);
    const callbacks = renderBoard();

    fireEvent.click(screen.getAllByRole('button', { name: 'Editar plantão' })[0]);
    fireEvent.change(screen.getByLabelText('Data do plantão'), {
      target: { value: '2026-07-31' },
    });
    fireEvent.change(screen.getByLabelText('Turno'), { target: { value: 'afternoon' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar plantão' }));

    await waitFor(() => {
      expect(mockedScheduleApi.updateSlot).toHaveBeenCalledWith('slot-1', {
        doctorId: 'doctor-2',
        teamId: 'team-1',
        slotDate: '2026-07-31',
        shiftType: 'afternoon',
        notes: 'Cobertura',
      });
      expect(callbacks.onSlotsChanged).toHaveBeenCalledWith([updatedSlot]);
    });
  });

  it('exige classificação antes de mover um plantão legado sem equipe', () => {
    const unclassifiedSlot: ScheduleSlot = {
      ...existingSlot,
      teamId: null,
      teamName: null,
      isUnclassified: true,
    };
    renderBoard({
      currentSchedule: {
        ...schedule,
        slots: [unclassifiedSlot],
      },
    });
    mockDragEndEvent = {
      active: {
        data: {
          current: {
            type: 'slot',
            doctorId: 'doctor-2',
            doctorName: 'Dr. Bruno Luz',
            slotId: 'slot-1',
          },
        },
      },
      over: {
        data: {
          current: {
            slotDate: '2026-07-30',
            shiftType: 'night',
          },
        },
      },
    };

    fireEvent.click(screen.getByRole('button', { name: 'Simular drop' }));

    expect(mockedScheduleApi.updateSlot).not.toHaveBeenCalled();
    expect(screen.getByText('Classifique o plantão com uma equipe antes de movê-lo.')).toBeInTheDocument();
    expect(screen.getByText('Classificar plantão', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByLabelText('Equipe')).toHaveValue('');
  });
});
