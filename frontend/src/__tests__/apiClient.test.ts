import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  api,
  ApiError,
  getStoredRefreshToken,
  getStoredToken,
  setStoredToken,
} from '../api/client';

describe('API client token persistence and 401 refresh flow', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('persists access and refresh tokens cleanly and clears both on sign-out', () => {
    setStoredToken('acc-1', 'ref-1');
    expect(getStoredToken()).toBe('acc-1');
    expect(getStoredRefreshToken()).toBe('ref-1');

    setStoredToken(null);
    expect(getStoredToken()).toBeNull();
    expect(getStoredRefreshToken()).toBeNull();
  });

  it('automatically refreshes expired token on 401 and retries original request', async () => {
    setStoredToken('expired-acc', 'valid-ref');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: 'Token expired' }), { status: 401 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'fresh-acc',
            refresh_token: 'fresh-ref',
            token_type: 'bearer',
            user: {
              id: 'u1',
              email: 'demo@buildguard.local',
              full_name: 'Demo',
              role: 'engineer',
              is_active: true,
              created_at: '2026-01-01T00:00:00Z',
            },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'u1',
            email: 'demo@buildguard.local',
            full_name: 'Demo',
            role: 'engineer',
            is_active: true,
            created_at: '2026-01-01T00:00:00Z',
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const user = await api.me();
    expect(user.email).toBe('demo@buildguard.local');
    expect(getStoredToken()).toBe('fresh-acc');
    expect(getStoredRefreshToken()).toBe('fresh-ref');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('throws typed ApiError with server detail when request fails without refresh', async () => {
    setStoredToken('acc-only');
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ detail: 'Project not found' }), { status: 404 })
        )
    );

    await expect(api.getDashboard('missing')).rejects.toEqual(
      new ApiError(404, 'Project not found')
    );
  });
});
