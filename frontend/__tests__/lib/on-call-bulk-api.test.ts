import type {
  OnCallAssignmentsBulkInput,
  OnCallAssignmentsBulkResponse,
} from '@/types';
import { onCallApi } from '@/lib/api/on_call';
import { createApiErrorFromResponse, fetchApi } from '@/lib/api/client';
import { shiftsApi } from '@/lib/api/shifts';

jest.mock('@/lib/api/client', () => ({
  ...jest.requireActual('@/lib/api/client'),
  fetchApi: jest.fn(),
}));

const mockedFetchApi = fetchApi as jest.MockedFunction<typeof fetchApi>;

describe('onCallApi.createAssignmentsBulk', () => {
  beforeEach(() => mockedFetchApi.mockReset());

  it('posts the exact snake_case bulk contract with its explicit idempotency key', async () => {
    const input: OnCallAssignmentsBulkInput = {
      contact_id: 'contact-1',
      dates: ['2026-09-21', '2026-09-22'],
      shift_ids: ['shift-morning', 'shift-night'],
    };
    const response: OnCallAssignmentsBulkResponse = { created_count: 4 };
    mockedFetchApi.mockResolvedValue(response);

    await expect(onCallApi.createAssignmentsBulk(input, 'bulk-key-1')).resolves.toEqual(response);

    expect(mockedFetchApi).toHaveBeenCalledTimes(1);
    expect(mockedFetchApi).toHaveBeenCalledWith('/api/on-call/assignments/bulk', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'bulk-key-1' },
      body: JSON.stringify({
        contact_id: 'contact-1',
        dates: ['2026-09-21', '2026-09-22'],
        shift_ids: ['shift-morning', 'shift-night'],
      }),
    });
  });

  it('preserves Retry-After on the shared error contract consumed by the page', async () => {
    const error = await createApiErrorFromResponse({
      status: 429,
      headers: new Headers({ 'Retry-After': '60' }),
      json: jest.fn().mockResolvedValue({
        detail: { code: 'RATE_LIMITED', message: 'Try again later' },
      }),
    } as unknown as Response);

    expect(error).toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      retryAfterSeconds: 60,
    });
  });
});

describe('shiftsApi.listShifts', () => {
  beforeEach(() => mockedFetchApi.mockReset());

  it('loads the authenticated hospital shifts and normalizes only their transport fields', async () => {
    mockedFetchApi.mockResolvedValue({
      shifts: [{
        id: 'shift-1',
        key: 'night',
        label: 'Noturno',
        start_time: '19:00:00',
        end_time: '07:00:00',
        color: 'violet',
        position: 2,
        is_active: true,
      }],
    });

    await expect(shiftsApi.listShifts()).resolves.toEqual([{
      id: 'shift-1',
      key: 'night',
      label: 'Noturno',
      startTime: '19:00',
      endTime: '07:00',
      color: 'violet',
      position: 2,
      isActive: true,
    }]);

    expect(mockedFetchApi).toHaveBeenCalledWith('/api/schedule/shifts', {});
  });
});
