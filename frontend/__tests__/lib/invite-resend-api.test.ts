import { userApi } from '@/lib/api/hospital';
import { fetchApi } from '@/lib/api/client';
import { ApiError, parseRetryAfterSeconds } from '@/lib/fetch';

jest.mock('@/lib/api/client', () => {
  const actual = jest.requireActual('@/lib/api/client');
  return { ...actual, fetchApi: jest.fn() };
});

const mockedFetchApi = jest.mocked(fetchApi);

describe('invite resend API contracts', () => {
  beforeEach(() => {
    mockedFetchApi.mockReset();
  });

  it('maps resend transport fields without changing the invite link', async () => {
    const inviteLink = 'https://frontend.example/auth/accept-invite?token=a%2Bb&type=recovery';
    mockedFetchApi.mockResolvedValueOnce({
      user_id: 'user-1',
      email: 'pending@example.test',
      status: 'resent',
      invite_link: inviteLink,
    });

    await expect(userApi.resendInvite('user-1', 'resend-key-1')).resolves.toEqual({
      userId: 'user-1',
      email: 'pending@example.test',
      status: 'resent',
      inviteLink,
    });
    expect(mockedFetchApi).toHaveBeenCalledWith(
      '/api/admin/users/user-1/resend-invite',
      {
        method: 'POST',
        headers: { 'Idempotency-Key': 'resend-key-1' },
        body: JSON.stringify({}),
        timeoutMs: 20000,
      },
    );
  });

  it('uses the preserved key for status without creating another one', async () => {
    mockedFetchApi.mockResolvedValueOnce({
      user_id: 'user-1',
      status: 'completed',
      invite_link: 'https://frontend.example/auth/accept-invite?token=full&type=recovery',
    });

    await expect(userApi.getResendInviteStatus('user-1', 'resend-key-1')).resolves.toEqual({
      userId: 'user-1',
      status: 'completed',
      inviteLink: 'https://frontend.example/auth/accept-invite?token=full&type=recovery',
    });
    expect(mockedFetchApi).toHaveBeenCalledWith(
      '/api/admin/users/user-1/resend-invite/status',
      {
        method: 'GET',
        headers: { 'Idempotency-Key': 'resend-key-1' },
        skipIdempotencyKey: true,
      },
    );
  });

  it('keeps the existing administrative list contract and does not add hospital authority', async () => {
    mockedFetchApi.mockResolvedValueOnce([
      {
        id: 'user-1',
        email: 'pending@example.test',
        full_name: 'Pending User',
        role: 'doctor',
        is_focal_point: false,
        activation_status: 'pending',
        activated_at: null,
        created_at: '2026-08-10T00:00:00Z',
      },
    ]);

    await userApi.getAll({ team_id: 'team-1' });

    expect(mockedFetchApi).toHaveBeenCalledWith('/api/admin/users?team_id=team-1');
    expect(JSON.stringify(mockedFetchApi.mock.calls[0])).not.toContain('hospital_id');
  });

  it('accepts only positive integer Retry-After values', () => {
    expect(parseRetryAfterSeconds(new Headers({ 'Retry-After': '17' }), 429)).toBe(17);
    expect(parseRetryAfterSeconds(new Headers({ 'Retry-After': '17' }), 503)).toBe(17);
    expect(parseRetryAfterSeconds(new Headers({ 'Retry-After': '0' }), 429)).toBeUndefined();
    expect(parseRetryAfterSeconds(new Headers({ 'Retry-After': '1.5' }), 429)).toBeUndefined();
    expect(parseRetryAfterSeconds(new Headers({ 'Retry-After': 'tomorrow' }), 429)).toBeUndefined();
    expect(parseRetryAfterSeconds(new Headers({ 'Retry-After': '17' }), 409)).toBeUndefined();
  });

  it('exposes retry metadata on ApiError without including sensitive response data', () => {
    const error = new ApiError(429, 'Quota exceeded', undefined, 'quota_exceeded', 17);

    expect(error).toMatchObject({
      status: 429,
      code: 'quota_exceeded',
      retryAfterSeconds: 17,
    });
    expect(error.message).toBe('Quota exceeded');
  });
});
