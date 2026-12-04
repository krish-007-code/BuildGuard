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
    }, 480);
  }, [onComplete]);

  // Safety timeout in case autoplay or codec playback stalls on an unsupported device
  useEffect(() => {
    const fallbackTimer = window.setTimeout(() => {
      triggerExit();
    }, 10000);
    return () => window.clearTimeout(fallbackTimer);
  }, [triggerExit]);

  // Allow Escape to skip smoothly
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        triggerExit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [triggerExit]);

  // Ensure muted autoplay kicks off promptly
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;

    try {
      const playPromise = typeof vid.play === 'function' ? vid.play() : undefined;
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // If autoplay fails completely, let fallback timeout handle exit cleanly
        });
      }
    } catch {
      // Safe fallback for environments without media playback support
    }
  }, []);

  return (
    <div
      role="dialog"
      aria-label="BuildGuard AI Intro Splash"
      className={`fixed inset-0 z-50 bg-[#090B0E] overflow-hidden transition-all duration-500 ease-out ${
        isFadingOut ? 'opacity-0 scale-[1.03] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      {/* Zooming Charcoal & Warm Drafting Gold Architectural Canvas matching the app theme */}
      <div
        className="splash-blue-zoom relative h-full w-full flex flex-col items-center justify-center px-5"
        style={{
          background:
            'radial-gradient(circle at 50% 44%, rgba(224, 159, 62, 0.24) 0%, rgba(224, 159, 62, 0.08) 38%, #12151B 70%, #0D1014 100%)',
        }}
      >
        {/* Subtle CAD Drafting Grid matching Workstation Viewport */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.18]"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(224,159,62,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(224,159,62,0.22) 1px, transparent 1px)',
            backgroundSize: '36px 36px',
          }}
        />

        {/* Subtle Corner Skip Button */}
        <button
          type="button"
          onClick={triggerExit}
          aria-label="Skip intro video"
          className="fixed top-[max(1.125rem,env(safe-area-inset-top))] right-[max(1.125rem,env(safe-area-inset-right))] z-20 px-3.5 py-1.5 rounded-[5px] text-[11px] font-medium tracking-[0.04em] text-[#E6EDF6]/80 hover:text-[#E09F3E] bg-[#151921]/85 hover:bg-[#1D222B] border border-[#E09F3E]/30 hover:border-[#E09F3E]/60 backdrop-blur-md transition-colors duration-150 cursor-pointer"
        >
          Skip
        </button>

        {/* Centered Medium-Sized Frameless Construction Animation */}
        <div className="splash-video-card relative z-10 w-[min(92vw,480px)] flex flex-col items-center gap-3">
          <div className="flex items-center gap-2 text-[#E6EDF6]">
            <span className="h-7 w-7 rounded-[5px] bg-[#151921]/90 border border-[#E09F3E]/45 flex items-center justify-center text-[#E09F3E]">
              <ShieldCheck className="w-4 h-4" />
            </span>
            <span className="text-sm font-semibold tracking-tight">BuildGuard AI</span>
          </div>

          <div
            className="relative w-full aspect-video overflow-hidden"
            style={{
              WebkitMaskImage:
                'radial-gradient(ellipse 68% 66% at 50% 48%, rgba(0,0,0,1) 44%, rgba(0,0,0,0.55) 70%, rgba(0,0,0,0) 96%)',
              maskImage:
                'radial-gradient(ellipse 68% 66% at 50% 48%, rgba(0,0,0,1) 44%, rgba(0,0,0,0.55) 70%, rgba(0,0,0,0) 96%)',
            }}
          >
            <video
              ref={videoRef}
              src="/splash-construction.mp4"
              autoPlay
              muted
              playsInline
              preload="auto"
              onEnded={triggerExit}
              onError={triggerExit}
              className="w-full h-full object-cover object-[47%_47%] scale-[1.12]"
            />
          </div>

          {/* Sentiment Quote */}
          <p className="text-[15px] sm:text-base font-medium tracking-[0.01em] text-[#E6EDF6] text-center">
            &ldquo;Built once in a lifetime.&rdquo;
          </p>
        </div>
      </div>
    </div>
  );
}
