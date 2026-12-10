"use client";

import { useEffect } from "react";

function isChromiumBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const hasChromeToken =
    /Chrome\/|Chromium\/|Edg\/|OPR\//.test(ua) && !/Firefox\//.test(ua);
  const isSafariOnly =
    /Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|OPR\//.test(ua);
  return hasChromeToken && !isSafariOnly;
}

/**
 * Mounts the SVG displacement filter for Liquid Glass refraction.
 * Enables `data-liquid-refraction="on"` on `<html>` only when both:
 * 1) the browser is Chromium (Safari parses backdrop-filter: url() without rendering), and
 * 2) the SVG filter element is already mounted in the DOM.
 */
export function LiquidGlassFilter({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    const root = document.documentElement;
    if (!enabled) {
      root.removeAttribute("data-liquid-refraction");
      return;
    }

    const filterNode = document.getElementById("velora-liquid-glass");
    if (filterNode && isChromiumBrowser()) {
      root.setAttribute("data-liquid-refraction", "on");
    } else {
      root.removeAttribute("data-liquid-refraction");
    }

    return () => {
      root.removeAttribute("data-liquid-refraction");
    };
  }, [enabled]);

  return (
    <svg
      aria-hidden="true"
      width="0"
      height="0"
      className="pointer-events-none fixed h-0 w-0 overflow-hidden"
    >
      <defs>
        <filter
          id="velora-liquid-glass"
          x="-5%"
          y="-5%"
          width="110%"
          height="110%"
          colorInterpolationFilters="sRGB"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.012 0.016"
            numOctaves="2"
            seed="7"
            result="noise"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="noise"
            scale="10"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
}
