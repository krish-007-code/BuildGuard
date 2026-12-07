import { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';

interface SplashScreenProps {
  onComplete: () => void;
}

export function SplashScreen({ onComplete }: SplashScreenProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const completedRef = useRef(false);
  const [isFadingOut, setIsFadingOut] = useState(false);

  const triggerExit = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    setIsFadingOut(true);
    window.setTimeout(() => {
      onComplete();
    }, 450);
  }, [onComplete]);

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
      role="dialog"
      aria-modal="true"
      aria-label="BuildGuard AI intro splash"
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
          onClick={triggerExit}
          aria-label="Skip intro video"
          className="fixed top-4 right-4 z-20 min-h-[40px] px-4 py-2 rounded-[8px] type-body font-bold text-[#141513] bg-[#FFFFFF] hover:bg-[#F7CE1E] border border-[#E2DFD6] cursor-pointer cad-transition"
        >
          Skip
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
