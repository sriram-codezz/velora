"use client";

import { useEffect, useState } from "react";
import { VeloraLogo } from "@/components/brand/VeloraLogo";

const SESSION_KEY = "velora-startup-seen";

export function StartupSplash() {
  const [visible, setVisible] = useState(false);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    try {
      if (window.sessionStorage.getItem(SESSION_KEY) === "1") return;
      window.sessionStorage.setItem(SESSION_KEY, "1");
    } catch {
      return;
    }

    setVisible(true);

    const fadeTimer = window.setTimeout(() => setFading(true), 920);
    const hideTimer = window.setTimeout(() => setVisible(false), 1450);

    const dismiss = () => {
      setFading(true);
      window.setTimeout(() => setVisible(false), 260);
    };

    window.addEventListener("pointerdown", dismiss, { once: true, passive: true });
    window.addEventListener("keydown", dismiss, { once: true, passive: true });

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(hideTimer);
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", dismiss);
    };
  }, []);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-label="Velora startup animation"
      style={{
        transition:
          "opacity 520ms cubic-bezier(0.22, 1, 0.36, 1), transform 520ms cubic-bezier(0.22, 1, 0.36, 1)",
      }}
      className={`fixed inset-0 z-50 flex items-center justify-center bg-bg/95 backdrop-blur-xl ${
        fading
          ? "pointer-events-none scale-[1.03] opacity-0"
          : "scale-100 opacity-100"
      }`}
    >
      <div className="flex flex-col items-center gap-4 text-center">
        <VeloraLogo
          variant="wordmark"
          className="h-14 w-auto sm:h-16"
        />
        <div className="flex items-center gap-2 font-mono text-lg font-semibold tracking-tight text-text sm:text-xl">
          <span className="text-accent">&gt;</span>
          <span className="startup-typewriter overflow-hidden whitespace-nowrap border-r-2 border-accent pr-1">
            compile()
          </span>
        </div>
        <span className="text-[11px] text-text-muted/75">
          Click or press any key to skip
        </span>
      </div>
    </div>
  );
}
