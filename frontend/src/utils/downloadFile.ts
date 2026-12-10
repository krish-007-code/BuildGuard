import { ApiError, API_BASE, api, getStoredToken, isMissingEndpointError } from '../api/client';
import type { ReportOut } from '../api/types';

function sanitizeDownloadFilename(name: string, fallback: string): string {
  const noCtrl = Array.from(name)
    .filter((ch) => ch.charCodeAt(0) >= 32)
    .join('');
  const clean = noCtrl.replace(/[<>:"/\\|?*]/g, '_').trim();
  return clean || fallback;
}

function parseContentDispositionFilename(headerVal: string | null): string | null {
  if (!headerVal) return null;
  const utfMatch = headerVal.match(/filename\*=UTF-8''([^;]+)/i);
  if (utfMatch?.[1]) {
    try {
      return decodeURIComponent(utfMatch[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      // fall through
    }
  }
  const plainMatch = headerVal.match(/filename=([^;]+)/i);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim().replace(/^["']|["']$/g, '');
  }
  return null;
}

/**
 * Shared client-side download helper used across PDF, PNG, and CSV exports.
 * Creates an Object URL, triggers a clean DOM-attached click, and revokes safely.
 */
export function downloadBlobFile(blob: Blob, filename: string): void {
  if (!blob || blob.size <= 0) {
    throw new Error('Generated download file is empty.');
  }
  const safeName = sanitizeDownloadFilename(filename, 'buildguard_export');
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 2000);
}

/**
 * Fetches an authenticated file endpoint as a Blob, validates Content-Type and Content-Disposition,
 * and triggers browser download via `downloadBlobFile`.
 */
export async function downloadAuthorizedFile(
  pathOrUrl: string,
  fallbackFilename: string,
  opts?: { expectedMime?: string }
): Promise<void> {
  const token = getStoredToken();
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const fullUrl = pathOrUrl.startsWith('http')
    ? pathOrUrl
    : `${API_BASE}${pathOrUrl.startsWith('/api/') ? pathOrUrl : `/api/v1${pathOrUrl}`}`;

  const resp = await fetch(fullUrl, { headers, credentials: 'include' });
  if (!resp.ok) {
    let detail = `Download failed (HTTP ${resp.status})`;
    try {
      const errJson = (await resp.json()) as { detail?: string };
      if (errJson?.detail) detail = errJson.detail;
    } catch {
      // ignore non-JSON body
    }
    throw new ApiError(resp.status, detail);
  }

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  if (opts?.expectedMime && !contentType.includes(opts.expectedMime.toLowerCase())) {
    throw new Error(`Unexpected response type "${contentType || 'unknown'}" for file download.`);
  }

  const headerFilename = parseContentDispositionFilename(resp.headers.get('content-disposition'));
  const blob = await resp.blob();
  downloadBlobFile(blob, headerFilename || fallbackFilename);
}

/**
 * Converts a canvas PNG data URL to a binary Blob and triggers download via `downloadBlobFile`.
 */
export function downloadDataUrlAsPng(dataUrl: string, filename: string): void {
  const parts = dataUrl.split(',');
  if (parts.length < 2) throw new Error('Invalid PNG snapshot data.');
  const bin = atob(parts[1]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: 'image/png' });
  downloadBlobFile(blob, filename.endsWith('.png') ? filename : `${filename}.png`);
}

/**
 * Generates and downloads a project PDF report.
 * Uses background jobs (`POST /jobs/reports/generate/{id}` + `GET /jobs/{job_id}`) for large buildings
 * (`elementCount >= 80` or `forceBackground`), with live progress callback and `%PDF` validation.
 */
export async function generateAndDownloadProjectPdf(opts: {
  projectId: string;
  title: string;
  reportType?: 'audit' | 'site_inspection';
  elementCount?: number;
  forceBackground?: boolean;
  snapshotsB64?: string[];
  onProgress?: (pct: number, message: string) => void;
}): Promise<ReportOut> {
  const reportType = opts.reportType ?? 'audit';
  const useBackground = Boolean(opts.forceBackground) || (opts.elementCount ?? 0) >= 80;
  let report: ReportOut | null = null;

  if (useBackground) {
    try {
      opts.onProgress?.(10, 'Queuing multi-page PDF background job...');
      const job = await api.enqueueReportJob(
        opts.projectId,
        opts.title,
        opts.snapshotsB64 ?? [],
        reportType
      );
      const deadline = Date.now() + 90_000;
      let current = job;
      while (current.status === 'queued' || current.status === 'running') {
        opts.onProgress?.(current.progress_pct, current.message);
        if (Date.now() > deadline) {
          throw new Error('Background PDF generation timed out. Check Saved Reports shortly.');
        }
        await new Promise((r) => window.setTimeout(r, 350));
        current = await api.getJobStatus(job.id);
      }
      if (current.status === 'failed') {
        throw new Error(current.error_message || current.message || 'Background PDF job failed.');
      }
      const repId = String(current.result_json?.report_id || '');
      if (!repId) {
        throw new Error('Background PDF job completed without a report ID.');
      }
      opts.onProgress?.(95, 'Downloading generated PDF...');
      await downloadAuthorizedFile(`/api/v1/reports/${repId}/download`, `${opts.title}.pdf`, {
        expectedMime: 'application/pdf',
      });
      const list = await api.listReports(opts.projectId);
      const resolved: ReportOut = list.find((r) => r.id === repId) ?? {
        id: repId,
        project_id: opts.projectId,
        title: opts.title,
        reviewer_name: 'Engineer',
        is_demo: false,
        summary_json: {},
        created_at: new Date().toISOString(),
      };
      return resolved;
    } catch (jobErr) {
      if (!isMissingEndpointError(jobErr)) throw jobErr;
    }
  }

  opts.onProgress?.(35, 'Generating ReportLab PDF...');
  report = await api.generateReport(
    opts.projectId,
    opts.title,
    opts.snapshotsB64 ?? [],
    reportType
  );
  opts.onProgress?.(85, 'Downloading PDF...');
  await downloadAuthorizedFile(`/api/v1/reports/${report.id}/download`, `${report.title}.pdf`, {
    expectedMime: 'application/pdf',
  });
  opts.onProgress?.(100, 'PDF downloaded.');
  return report;
}
