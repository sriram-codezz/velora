"use client";

import { useRef, useState } from "react";
import { Play } from "lucide-react";

interface MagneticRunButtonProps {
  onClick: () => void;
  disabled?: boolean;
  enableMotion: boolean;
}

export function MagneticRunButton({
  onClick,
  disabled,
  enableMotion,
}: MagneticRunButtonProps) {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [rippleKey, setRippleKey] = useState(0);

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!enableMotion || !btnRef.current) return;
    if (window.matchMedia("(pointer: coarse)").matches) return;
    const rect = btnRef.current.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    setOffset({
      x: Math.max(-6, Math.min(6, dx * 0.18)),
      y: Math.max(-4, Math.min(4, dy * 0.18)),
    });
  };

  const handlePointerLeave = () => {
    if (offset.x !== 0 || offset.y !== 0) {
      setOffset({ x: 0, y: 0 });
    }
  };

  const handleClick = () => {
    if (enableMotion) {
      setRippleKey((k) => k + 1);
    }
    onClick();
  };

  return (
    <button
      ref={btnRef}
      type="button"
      disabled={disabled}
      onClick={handleClick}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      title="Run code (Ctrl/Cmd+Enter)"
      style={{
        transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
        transition: "transform 420ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease",
      }}
      className="velora-specular group relative inline-flex items-center gap-1.5 overflow-hidden rounded-md bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-fg shadow-sm hover:shadow-md active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {rippleKey > 0 && enableMotion && (
        <span
          key={rippleKey}
          aria-hidden="true"
          className="btn-ripple pointer-events-none absolute inset-0 rounded-md bg-white/30"
        />
      )}
      <Play className="relative h-3.5 w-3.5 fill-current transition-transform duration-300 group-hover:scale-110" aria-hidden="true" />
      <span className="relative">Run</span>
    </button>
  );
}
