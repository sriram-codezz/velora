"use client";

import { useEffect, useRef } from "react";
import { THEMES, type ThemeId } from "@/lib/themes/tokens";

interface CursorEffectsProps {
  themeId: ThemeId;
  performanceMode: boolean;
  autoDegraded: boolean;
  isTyping: boolean;
}

interface TrailParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  maxAge: number;
  size: number;
}

interface ClickBurst {
  x: number;
  y: number;
  age: number;
  maxAge: number;
}

export function CursorEffects({
  themeId,
  performanceMode,
  autoDegraded,
  isTyping,
}: CursorEffectsProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isTypingRef = useRef(isTyping);
  isTypingRef.current = isTyping;

  useEffect(() => {
    const onTypingEvent = (event: Event) => {
      const detail = (event as CustomEvent<boolean>).detail;
      isTypingRef.current = Boolean(detail);
    };
    window.addEventListener("velora:typing", onTypingEvent);
    return () => window.removeEventListener("velora:typing", onTypingEvent);
  }, []);

  const theme = THEMES[themeId];
  const trailColor = theme.cursor.trailColor;
  const motionEnabled =
    !performanceMode && !autoDegraded && theme.motionIntensity !== "none";

  useEffect(() => {
    if (typeof window === "undefined") return;
    const isTouch = window.matchMedia("(pointer: coarse)").matches;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (isTouch || reduced || !motionEnabled) return;

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d") ?? null;
    const particles: TrailParticle[] = [];
    const bursts: ClickBurst[] = [];

    let tx = -9999;
    let ty = -9999;
    // Silky inertia-lerped coordinates for spotlight (--mx/--my) and halo ring
    let sx = -9999;
    let sy = -9999;
    let rx = -9999;
    let ry = -9999;
    let px = 0;
    let py = 0;
    let targetPx = 0;
    let targetPy = 0;
    let ringRadius = 15;
    let targetRingRadius = 15;
    let inEditor = false;
    let isHoverInteractive = false;
    let hasPointer = false;
    let rafId = 0;
    let dpr = 1;

    const resize = () => {
      if (!canvas) return;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };
    resize();
    window.addEventListener("resize", resize, { passive: true });

    const classifyTarget = (target: EventTarget | null) => {
      if (!(target instanceof Element)) {
        inEditor = false;
        isHoverInteractive = false;
        targetRingRadius = 15;
        return;
      }
      inEditor = Boolean(
        target.closest(".cm-editor, textarea, input[type='text']"),
      );
      isHoverInteractive = Boolean(
        target.closest("button, a, select, [role='button'], [role='option']"),
      );
      targetRingRadius = isHoverInteractive ? 24 : inEditor ? 11 : 15;
    };

    const onPointerMove = (e: PointerEvent) => {
      tx = e.clientX;
      ty = e.clientY;
      targetPx = (tx / Math.max(1, window.innerWidth) - 0.5) * 2;
      targetPy = (ty / Math.max(1, window.innerHeight) - 0.5) * 2;

      if (!hasPointer) {
        sx = tx;
        sy = ty;
        rx = tx;
        ry = ty;
        hasPointer = true;
      }
      classifyTarget(e.target);

      if (!isTypingRef.current) {
        const count = theme.motionIntensity === "full" ? 2 : 1;
        for (let i = 0; i < count; i++) {
          particles.push({
            x: tx + (Math.random() - 0.5) * 3,
            y: ty + (Math.random() - 0.5) * 3,
            vx: (Math.random() - 0.5) * 0.35,
            vy: (Math.random() - 0.5) * 0.35 - 0.12,
            age: 0,
            maxAge: theme.motionIntensity === "full" ? 28 : 22,
            size: theme.motionIntensity === "full" ? 3.2 : 2.3,
          });
        }
        if (particles.length > 44) {
          particles.splice(0, particles.length - 44);
        }
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      tx = e.clientX;
      ty = e.clientY;
      bursts.push({ x: tx, y: ty, age: 0, maxAge: 28 });
      if (bursts.length > 8) bursts.shift();
    };

    const onPointerLeave = () => {
      hasPointer = false;
      targetPx = 0;
      targetPy = 0;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    document.addEventListener("pointerleave", onPointerLeave, { passive: true });

    const root = document.documentElement;

    const tick = () => {
      rafId = requestAnimationFrame(tick);
      if (document.hidden) return;

      // Silky Expo-like inertia interpolation for spotlight & parallax
      if (hasPointer) {
        sx += (tx - sx) * 0.11;
        sy += (ty - sy) * 0.11;
        rx += (tx - rx) * 0.18;
        ry += (ty - ry) * 0.18;
        ringRadius += (targetRingRadius - ringRadius) * 0.16;

        root.style.setProperty("--mx", `${sx.toFixed(1)}px`);
        root.style.setProperty("--my", `${sy.toFixed(1)}px`);
      }

      px += (targetPx - px) * 0.06;
      py += (targetPy - py) * 0.06;
      if (Math.abs(px) > 0.001 || Math.abs(py) > 0.001) {
        root.style.setProperty("--px", px.toFixed(4));
        root.style.setProperty("--py", py.toFixed(4));
      }

      if (!canvas || !ctx) return;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.age += 1;
        p.x += p.vx;
        p.y += p.vy;
        if (p.age >= p.maxAge) {
          particles.splice(i, 1);
          continue;
        }
        const t = p.age / p.maxAge;
        const life = (1 - t) * (1 - t); // Smooth quadratic fade
        ctx.globalAlpha = life * (inEditor ? 0.16 : 0.45);
        ctx.fillStyle = trailColor;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.7, (1 - t) * p.size), 0, Math.PI * 2);
        ctx.fill();
      }

      for (let i = bursts.length - 1; i >= 0; i--) {
        const b = bursts[i];
        b.age += 1;
        if (b.age >= b.maxAge) {
          bursts.splice(i, 1);
          continue;
        }
        const t = b.age / b.maxAge;
        const easeOut = 1 - Math.pow(1 - t, 3); // Cubic ease-out
        ctx.globalAlpha = (1 - easeOut) * 0.55;
        ctx.strokeStyle = trailColor;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 8 + easeOut * 38, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (hasPointer) {
        ctx.globalAlpha = inEditor ? 0.16 : isHoverInteractive ? 0.65 : 0.36;
        ctx.strokeStyle = trailColor;
        ctx.lineWidth = isHoverInteractive ? 1.75 : 1.2;
        ctx.beginPath();
        ctx.arc(rx, ry, ringRadius, 0, Math.PI * 2);
        ctx.stroke();

        if (isHoverInteractive) {
          ctx.globalAlpha = 0.08;
          ctx.fillStyle = trailColor;
          ctx.beginPath();
          ctx.arc(rx, ry, ringRadius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.globalAlpha = 1;
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointerleave", onPointerLeave);
      root.style.removeProperty("--mx");
      root.style.removeProperty("--my");
      root.style.removeProperty("--px");
      root.style.removeProperty("--py");
    };
  }, [motionEnabled, theme.motionIntensity, trailColor]);

  if (!motionEnabled) return null;

  return (
    <>
      <div
        aria-hidden="true"
        className="velora-mouse-grid pointer-events-none fixed inset-0 z-30"
      />
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-40"
      />
    </>
  );
}
