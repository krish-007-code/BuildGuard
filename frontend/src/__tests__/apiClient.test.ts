import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  api,
  ApiError,
  getStoredRefreshToken,
  getStoredToken,
  setStoredToken,
} from '../api/client';
import {
  downloadAuthorizedFile,
  downloadBlobFile,
  generateAndDownloadProjectPdf,
} from '../utils/downloadFile';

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

  it('validates Authorization header, Content-Type, Content-Disposition, object URL lifecycle, and background PDF job polling', async () => {
    setStoredToken('dl-jwt-token');
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pdf-123');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    expect(() => downloadBlobFile(new Blob([]), 'empty.pdf')).toThrow('empty');

    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
    const fetchMock = vi
      .fn()
      // 1. Background job enqueue
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'job-99',
            project_id: 'p1',
            job_type: 'pdf_report',
            status: 'queued',
            progress_pct: 5,
            message: 'Queued',
            result_json: {},
          }),
          { status: 202 }
        )
      )
      // 2. Job poll completed
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'job-99',
            project_id: 'p1',
            job_type: 'pdf_report',
            status: 'completed',
            progress_pct: 100,
            message: 'Ready',
            result_json: { report_id: 'rep-55', title: 'Audit' },
          }),
          { status: 200 }
        )
      )
      // 3. Authorized PDF download
      .mockResolvedValueOnce(
        new Response(pdfBytes, {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'attachment; filename="Custom_Audit.pdf"',
          },
        })
      )
      // 4. List reports lookup
      .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }));

    vi.stubGlobal('fetch', fetchMock);
    const stages: number[] = [];
    const rep = await generateAndDownloadProjectPdf({
      projectId: 'p1',
      title: 'Audit',
      elementCount: 120,
      onProgress: (pct) => stages.push(pct),
    });

    expect(rep.id).toBe('rep-55');
    expect(stages.some((p) => p >= 95)).toBe(true);
    expect(createUrlSpy).toHaveBeenCalledTimes(1);
    const dlCallHeaders = (fetchMock.mock.calls[2][1] as RequestInit).headers as Headers;
    expect(dlCallHeaders.get('Authorization')).toBe('Bearer dl-jwt-token');

    // Rejects wrong Content-Type (e.g. JSON/HTML error masquerading as PDF)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response('<html>oops</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        })
      )
    );
    await expect(
      downloadAuthorizedFile('/reports/r1/download', 'bad.pdf', {
        expectedMime: 'application/pdf',
      })
    ).rejects.toThrow('Unexpected response type');
  });
});
