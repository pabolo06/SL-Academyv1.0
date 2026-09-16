import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import MonthGrid from '@/components/schedule/MonthGrid';
import { scheduleApi } from '@/lib/api';

jest.mock('@/lib/api', () => ({
  scheduleApi: {
    createSlotsBulk: jest.fn(),
    copyRange: jest.fn(),
  },
}));

const createSlotsBulk = scheduleApi.createSlotsBulk as jest.Mock;

describe('MonthGrid', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    createSlotsBulk.mockResolvedValue({
      created: [],
      skipped: 0,
      skippedPublishedWeeks: [],
    });
  });

  it('turns selected cells into one bulk request', async () => {
    const onChanged = jest.fn();
    render(
      <MonthGrid
        month={new Date(2026, 4, 1)}
        schedules={[]}
        doctors={[{ id: 'doctor-1', fullName: 'Dra. Ana' }]}
        teams={[{
          id: 'team-1',
          name: 'UTI',
          sectorId: 'sector-1',
          sectorName: 'Crítico',
          description: null,
          isActive: true,
          activeDoctorsCount: 1,
          members: [],
        }]}
        shifts={[{
          id: 'shift-1',
          key: 'morning',
          label: 'Manhã',
          startTime: '07:00',
          endTime: '13:00',
          color: 'amber',
          position: 0,
          isActive: true,
        }]}
        isLoading={false}
        onMonthChange={jest.fn()}
        onChanged={onChanged}
      />
    );

    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'doctor-1' } });
    fireEvent.change(selects[1], { target: { value: 'team-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Manhã em 01/05/2026' }));
    fireEvent.click(screen.getByRole('button', { name: /Aplicar em 1 célula/ }));

    await waitFor(() => expect(createSlotsBulk).toHaveBeenCalledWith([{
      doctorId: 'doctor-1',
      teamId: 'team-1',
      slotDate: '2026-05-01',
      shiftType: 'morning',
    }]));
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
});
