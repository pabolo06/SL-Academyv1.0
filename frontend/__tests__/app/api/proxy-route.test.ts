/** @jest-environment node */
import type { NextRequest } from 'next/server';

import { POST } from '@/app/api/[...proxy]/route';

function request(): NextRequest {
  return {
    nextUrl: new URL('https://app.example.com/api/auth/login/gestor'),
    method: 'POST',
    headers: new Headers({ 'content-type': 'application/json' }),
    arrayBuffer: jest.fn().mockResolvedValue(new ArrayBuffer(0)),
  } as unknown as NextRequest;
}

describe('API proxy response forwarding', () => {
  it('does not forward compression headers after rebuilding the response body', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response('{"success":true}', {
      status: 200,
      headers: {
        'content-encoding': 'gzip',
        'content-length': '99',
        'content-type': 'application/json',
      },
    }));

    const response = await POST(request());

    expect(response.headers.get('content-encoding')).toBeNull();
    expect(response.headers.get('content-length')).toBeNull();
    expect(response.headers.get('content-type')).toBe('application/json');
    await expect(response.text()).resolves.toBe('{"success":true}');
  });
});
