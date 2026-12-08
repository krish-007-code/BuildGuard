import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import { AuthorizedImage } from '../components/AuthorizedImage';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { LoginGate } from '../components/LoginGate';
import { useWorkstationStore } from '../stores/useWorkstationStore';

describe('Resilience & UI Component Safety', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useWorkstationStore.setState({ user: null });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders accessible role="img" fallback, resolves Bearer blob URL, and revokes on unmount', async () => {
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const fetchSpy = vi
      .spyOn(api, 'fetchAuthorizedBlobUrl')
      .mockResolvedValue('blob:http://localhost/photo-123');

    const { unmount } = render(
      <AuthorizedImage src="/api/v1/photos/p1/image" alt="Site Shear Wall" className="h-24 w-24" />
    );
    expect(screen.getByRole('img', { name: 'Site Shear Wall' })).toBeInTheDocument();

    await waitFor(() => {
      const img = screen.getByRole('img', { name: 'Site Shear Wall' }) as HTMLImageElement;
      expect(img.tagName).toBe('IMG');
      expect(img.src).toContain('blob:http://localhost/photo-123');
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    unmount();
    expect(revokeSpy).toHaveBeenCalledWith('blob:http://localhost/photo-123');
  });

  it('marks failed AuthorizedImage requests cleanly without throwing', async () => {
    vi.spyOn(api, 'fetchAuthorizedBlobUrl').mockRejectedValue(new Error('404 Not Found'));
    render(<AuthorizedImage src="/api/v1/photos/missing/image" alt="Missing Wall Photo" />);
    await waitFor(() => {
      expect(
        screen.getByRole('img', { name: 'Missing Wall Photo (unavailable)' })
      ).toBeInTheDocument();
    });
  });

  it('catches runtime render crashes inside ErrorBoundary and displays alert recovery UI', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Crashy = () => {
      throw new Error('Three.js WebGL context lost');
    };
    render(
      <ErrorBoundary>
        <Crashy />
      </ErrorBoundary>
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Three.js WebGL context lost');
    expect(screen.getByRole('button', { name: 'Reload Workstation' })).toBeInTheDocument();
  });

  it('handles LoginGate demo session launch and displays error alerts on failure', async () => {
    vi.spyOn(api, 'probeHealth').mockResolvedValue(true);
    const demoSpy = vi
      .spyOn(api, 'demoSession')
      .mockRejectedValueOnce(new Error('Backend warming up'))
      .mockResolvedValueOnce({
        access_token: 'tok_abc',
        refresh_token: 'ref_abc',
        token_type: 'bearer',
        user: {
          id: 'u1',
          email: 'demo@buildguard.local',
          full_name: 'Demo Engineer',
          role: 'engineer',
          is_active: true,
          created_at: '2026-12-08T00:00:00Z',
        },
      });

    render(<LoginGate autoEnterEnabled={false} />);
    const btn = screen.getByRole('button', { name: /Start your construction/i });
    fireEvent.click(btn);
    expect(await screen.findByRole('alert')).toHaveTextContent('Backend warming up');

    fireEvent.click(btn);
    await waitFor(() => {
      expect(useWorkstationStore.getState().user?.email).toBe('demo@buildguard.local');
    });
    expect(demoSpy).toHaveBeenCalledTimes(2);
  });
});
