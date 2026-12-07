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

  useEffect(() => {
    if (!needsAuth) return;
    const ac = new AbortController();
    let createdUrl: string | null = null;
    api
      .fetchAuthorizedBlobUrl(src, ac.signal)
      .then((url) => {
        if (!ac.signal.aborted) {
          createdUrl = url;
          setBlobState({ src, url });
        } else {
          URL.revokeObjectURL(url);
        }
      })
      .catch(() => {
        // Ignore transient or cancelled loads
      });
    return () => {
      ac.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [src, needsAuth]);

  const resolvedSrc = !needsAuth ? src : blobState?.src === src ? blobState.url : undefined;
  if (!resolvedSrc) {
    return <div className={className} aria-label={alt} />;
  }
  return <img src={resolvedSrc} alt={alt} className={className} />;
}
