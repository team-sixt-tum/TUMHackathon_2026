import { useEffect, useState } from 'react';

const MOBILE_UA_RE =
  /Android|webOS|iPhone|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Windows Phone/i;

/**
 * Reliable mobile-phone detector.
 *
 * Returns `true` for:
 * - Explicit `?mobile=1` override
 * - Mobile phone User-Agent / UA-CH `mobile: true`
 * - Coarse-pointer handheld touch devices
 * - Phone-sized viewports: Portrait (width <= 600px) or Phone Landscape (height <= 460px & width <= 940px)
 *
 * Standard laptops & desktops (1280x800, 1440x900, 1920x1080, and half-screen splits >= 640px wide)
 * always return `false` so the laptop representation stays 100% untouched.
 */
export function detectMobileDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }

  const params = new URLSearchParams(window.location.search);
  const override = params.get('mobile');
  if (override === '1' || override === 'true') return true;
  if (override === '0' || override === 'false') return false;

  const ua = navigator.userAgent || '';
  if (MOBILE_UA_RE.test(ua)) {
    return true;
  }

  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  if (uaData?.mobile === true) {
    return true;
  }

  const w = window.innerWidth;
  const h = window.innerHeight;

  // Phone-sized viewport (portrait phone <= 600px wide, or landscape phone <= 460px tall & <= 940px wide)
  if (w <= 600 || (h <= 460 && w <= 940)) {
    return true;
  }

  // Fallback for mobile browsers requesting desktop UA on a small coarse-pointer screen
  const coarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const noHover =
    typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches;
  const maxTouch = navigator.maxTouchPoints ?? 0;
  const shortestSide = Math.min(window.screen?.width || w, window.screen?.height || h);

  if (coarsePointer && noHover && maxTouch > 0 && shortestSide <= 600) {
    return true;
  }

  return false;
}

/**
 * Reactively syncs `html.mobile-mode` and `html.mobile-landscape` / `html.mobile-portrait`
 * classes and returns `{ isMobile, isLandscape }`.
 */
export function useMobileMode(): { isMobile: boolean; isLandscape: boolean } {
  const [isMobile, setIsMobile] = useState<boolean>(() => detectMobileDevice());
  const [isLandscape, setIsLandscape] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth > window.innerHeight : false
  );

  useEffect(() => {
    const html = document.documentElement;

    const sync = () => {
      const mobile = detectMobileDevice();
      const land = window.innerWidth > window.innerHeight;
      setIsMobile(mobile);
      setIsLandscape(land);

      if (!mobile) {
        html.classList.remove('mobile-mode', 'mobile-landscape', 'mobile-portrait');
        html.style.removeProperty('--app-vh');
        return;
      }

      html.classList.add('mobile-mode');
      html.classList.toggle('mobile-landscape', land);
      html.classList.toggle('mobile-portrait', !land);
      const vh = (window.visualViewport?.height ?? window.innerHeight) * 0.01;
      html.style.setProperty('--app-vh', `${vh}px`);
    };

    sync();
    window.addEventListener('resize', sync);
    window.addEventListener('orientationchange', sync);
    window.visualViewport?.addEventListener('resize', sync);

    return () => {
      window.removeEventListener('resize', sync);
      window.removeEventListener('orientationchange', sync);
      window.visualViewport?.removeEventListener('resize', sync);
      html.classList.remove('mobile-mode', 'mobile-landscape', 'mobile-portrait');
      html.style.removeProperty('--app-vh');
    };
  }, []);

  return { isMobile, isLandscape };
}
