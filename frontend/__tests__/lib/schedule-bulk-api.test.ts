import { scheduleApi } from '@/lib/api/schedule';
import { fetchApi } from '@/lib/api/client';

jest.mock('@/lib/api/client', () => ({
  ...jest.requireActual('@/lib/api/client'),
  fetchApi: jest.fn(),
}));

const mockedFetchApi = fetchApi as jest.MockedFunction<typeof fetchApi>;

describe('scheduleApi monthly manager operations', () => {
  beforeEach(() => mockedFetchApi.mockReset());

  it('sends all selected cells in one bulk request', async () => {
    mockedFetchApi.mockResolvedValue({
      created: [],
      skipped: 1,
      skipped_published_weeks: [],
    });

    await scheduleApi.createSlotsBulk([
      {
        doctorId: 'doctor-1',
        teamId: 'team-1',
        slotDate: '2026-05-04',
        shiftType: 'morning',
      },
      {
        doctorId: 'doctor-1',
        teamId: 'team-1',
        slotDate: '2026-05-05',
        shiftType: 'night',
      },
    ]);

    expect(mockedFetchApi).toHaveBeenCalledTimes(1);
    expect(mockedFetchApi).toHaveBeenCalledWith('/api/schedule/slots/bulk', {
      method: 'POST',
      body: JSON.stringify({
        slots: [
          {
            doctor_id: 'doctor-1',
            team_id: 'team-1',
            slot_date: '2026-05-04',
            shift_type: 'morning',
          },
          {
            doctor_id: 'doctor-1',
            team_id: 'team-1',
            slot_date: '2026-05-05',
            shift_type: 'night',
          },
        ],
      }),
    });
  });

  it('keeps the copy contract week-aligned and exposes protected weeks', async () => {
    mockedFetchApi.mockResolvedValue({
      created: [],
      skipped: 4,
      skipped_published_weeks: ['2026-05-04'],
    });

    await expect(scheduleApi.copyRange({
      sourceStart: '2026-04-01',
      sourceEnd: '2026-04-28',
      targetStart: '2026-04-29',
    })).resolves.toEqual({
      created: [],
      skipped: 4,
      skippedPublishedWeeks: ['2026-05-04'],
    });

    expect(mockedFetchApi).toHaveBeenCalledWith('/api/schedule/copy', {
      method: 'POST',
      body: JSON.stringify({
        source_start: '2026-04-01',
        source_end: '2026-04-28',
        target_start: '2026-04-29',
      }),
    });
  });

  it('loads the manager range without using the doctor month endpoint', async () => {
    mockedFetchApi.mockResolvedValue([]);

    await expect(scheduleApi.getRange('2026-05-01', '2026-05-31')).resolves.toEqual([]);

    expect(mockedFetchApi).toHaveBeenCalledWith(
      '/api/schedule/range?start=2026-05-01&end=2026-05-31'
    );
  });
});
