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
      aria-label="BuildGuard AI intro splash"
      className={`fixed inset-0 z-50 bg-[#F7F5EE] overflow-hidden transition-opacity duration-300 ease-out ${
        isFadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="splash-blue-zoom relative h-full w-full flex flex-col items-center justify-center p-6 bg-[#F7F5EE]">
        <button
          type="button"
          onClick={triggerExit}
          aria-label="Skip intro video"
          className="fixed top-4 right-4 z-20 min-h-[40px] px-4 py-2 rounded-[8px] type-body font-bold text-[#141513] bg-[#FFFFFF] hover:bg-[#F7CE1E] border border-[#E2DFD6] cursor-pointer cad-transition"
        >
          Skip
        </button>

        <div className="splash-video-card relative z-10 w-[min(92vw,680px)] flex flex-col items-center gap-6">
          <div className="flex items-center gap-3 text-[#141513]">
            <span className="h-10 w-10 rounded-[8px] bg-[#141513] border border-[#262723] flex items-center justify-center text-[#F7CE1E]">
              <ShieldCheck className="w-5 h-5" />
            </span>
            <span className="type-page-title text-[#141513]">BuildGuard AI</span>
          </div>

          <video
            ref={videoRef}
            src="/splash-construction.mp4"
            autoPlay
            muted
            playsInline
            preload="auto"
            onEnded={triggerExit}
            onError={triggerExit}
            className="w-full h-auto block"
          />

          <p className="type-body font-bold text-[#171715] text-center">
            &ldquo;Built once in a lifetime.&rdquo;
          </p>
        </div>
      </div>
    </div>
  );
}
