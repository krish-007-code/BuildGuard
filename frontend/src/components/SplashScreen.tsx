import { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { useDialogAccessibility } from '../utils/dialogAccessibility';

interface SplashScreenProps {
  onComplete: () => void;
}

export function SplashScreen({ onComplete }: SplashScreenProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const completedRef = useRef(false);
  const splashDialogRef = useRef<HTMLDivElement>(null);
  const [isFadingOut, setIsFadingOut] = useState(false);

  const triggerExit = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    setIsFadingOut(true);
    window.setTimeout(() => {
      onComplete();
    }, 450);
  }, [onComplete]);
  useDialogAccessibility(true, triggerExit, splashDialogRef);

  useEffect(() => {
    const fallbackTimer = window.setTimeout(() => {
      triggerExit();
    }, 10000);
    return () => window.clearTimeout(fallbackTimer);
  }, [triggerExit]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        triggerExit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [triggerExit]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;

    try {
      const playPromise = typeof vid.play === 'function' ? vid.play() : undefined;
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // Fallback timeout exits safely when autoplay is unavailable
        });
      }
    } catch {
      // Safe fallback
    }
  }, []);

  return (
    <div
      ref={splashDialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="BuildGuard AI intro splash"
      onClick={(event) => {
        if (event.target === event.currentTarget) triggerExit();
      }}
      className={`fixed inset-0 z-50 bg-[#141513] overflow-hidden transition-opacity duration-300 ease-out ${
        isFadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="relative h-full w-full overflow-hidden bg-[#141513]">
        <video
          ref={videoRef}
          src="/splash-construction.mp4"
          autoPlay
          muted
          playsInline
          preload="auto"
          aria-label="Full screen architectural construction intro animation"
          onEnded={triggerExit}
          onError={triggerExit}
          className="absolute inset-0 w-full h-full object-cover"
        />

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-black/30"
        />

        <div className="fixed top-4 left-4 z-20 inline-flex items-center gap-3 px-4 py-2 rounded-[12px] bg-[#141513]/85 border border-[#34352F] text-white">
          <span className="h-9 w-9 rounded-[8px] bg-[#232420] border border-[#34352F] flex items-center justify-center text-[#F7CE1E]">
            <ShieldCheck className="w-5 h-5" />
          </span>
          <span className="type-section-heading text-white">BuildGuard AI</span>
        </div>

        <button
          type="button"
          aria-label="Close intro"
          onClick={triggerExit}
          className="fixed top-4 right-4 z-30 min-h-[40px] min-w-[40px] rounded-[8px] border border-[#34352F] bg-[#141513]/85 text-white flex items-center justify-center hover:bg-[#232420] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-20 px-5 py-2 rounded-[12px] bg-[#141513]/85 border border-[#34352F]">
          <p className="type-body font-bold text-[#F7CE1E] text-center whitespace-nowrap">
            &ldquo;Built once in a lifetime.&rdquo;
          </p>
        </div>
      </div>
    </div>
  );
}
