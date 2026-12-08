import { useEffect, useState } from 'react';
import { api } from '../api/client';

interface AuthorizedImageProps {
  src: string;
  alt: string;
  className?: string;
}

/**
 * Renders images stored behind authenticated API endpoints by fetching
 * them with the active Bearer token into a lifecycle-managed ObjectURL.
 */
export function AuthorizedImage({ src, alt, className }: AuthorizedImageProps) {
  const needsAuth = src.startsWith('/api/') || src.startsWith('http');
  const [blobState, setBlobState] = useState<{ src: string; url: string } | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!needsAuth) return;
    const ac = new AbortController();
    let createdUrl: string | null = null;
    api
      .fetchAuthorizedBlobUrl(src, ac.signal)
      .then((url) => {
        if (!ac.signal.aborted) {
          createdUrl = url;
          setFailedSrc(null);
          setBlobState({ src, url });
        } else {
          URL.revokeObjectURL(url);
        }
      })
      .catch(() => {
        if (!ac.signal.aborted) {
          setFailedSrc(src);
        }
      });
    return () => {
      ac.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [src, needsAuth]);

  const resolvedSrc = !needsAuth ? src : blobState?.src === src ? blobState.url : undefined;
  if (!resolvedSrc) {
    const label = failedSrc === src ? `${alt} (unavailable)` : alt;
    return <div role="img" className={className} aria-label={label} />;
  }
  return <img src={resolvedSrc} alt={alt} className={className} />;
}
