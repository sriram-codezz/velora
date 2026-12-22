import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { CursorVariant, ThemeId } from '../themes/themes';

interface MouseCursorOverlayProps {
  enabled: boolean;
  cursorVariant: CursorVariant;
  themeId: ThemeId;
}

interface HalftoneDot {
  x: number;
  y: number;
  r: number;
  opacity: number;
}

function generateHalftoneCrescentDots(): HalftoneDot[] {
  const dots: HalftoneDot[] = [];
  const peakAngle = Math.PI * 0.25;
  const radii = [25, 30, 35, 40, 45];

  radii.forEach((radius, rowIdx) => {
    const angularStep = 0.175;
    const phase = rowIdx % 2 === 1 ? angularStep * 0.5 : 0;

    for (let theta = phase; theta < Math.PI * 2; theta += angularStep) {
      const cosDiff = Math.cos(theta - peakAngle);
      const angularWeight = Math.max(0, (cosDiff + 0.56) / 1.56);
      if (angularWeight <= 0.05) continue;

      const easedAngular = Math.pow(angularWeight, 1.28);
      const radialCenter = 35.5 + 2.2 * cosDiff;
      const radialSpan = 4.5 + 7.5 * easedAngular;
      const radialWeight = Math.max(0, 1 - Math.abs(radius - radialCenter) / radialSpan);
      if (radialWeight <= 0.05) continue;

      const strength = easedAngular * radialWeight;
      const dotR = Number((2.15 * Math.pow(strength, 0.78)).toFixed(2));
      if (dotR < 0.32) continue;

      dots.push({
        x: Number((Math.cos(theta) * radius).toFixed(2)),
        y: Number((Math.sin(theta) * radius).toFixed(2)),
        r: dotR,
        opacity: Number(Math.min(1, 0.4 + strength * 0.65).toFixed(2)),
      });
    }
  });

  return dots;
}

function renderCursorRingSvg(variant: CursorVariant, dots: HalftoneDot[]) {
  switch (variant) {
    case 'aurora-prism':
      return (
        <svg viewBox="-50 -50 100 100" width="66" height="66">
          <defs>
            <linearGradient id="aurora-arc-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="var(--cursor-primary)" />
              <stop offset="55%" stopColor="var(--cursor-secondary, #a78bfa)" />
              <stop offset="100%" stopColor="#38bdf8" />
            </linearGradient>
          </defs>
          <circle
            cx="0"
            cy="0"
            r="34"
            fill="none"
            stroke="url(#aurora-arc-grad)"
            strokeWidth="2.4"
            strokeDasharray="46 18 22 18"
            strokeLinecap="round"
          />
          <circle
            cx="0"
            cy="0"
            r="24"
            fill="none"
            stroke="var(--cursor-secondary, #a78bfa)"
            strokeOpacity="0.6"
            strokeWidth="1.3"
            strokeDasharray="12 16"
          />
          {[0, 90, 180, 270].map((deg) => {
            const rad = (deg * Math.PI) / 180;
            return (
              <circle
                key={deg}
                cx={Math.cos(rad) * 41}
                cy={Math.sin(rad) * 41}
                r="2.1"
                fill="var(--cursor-primary)"
              />
            );
          })}
        </svg>
      );

    case 'sakura-petal':
      return (
        <svg viewBox="-50 -50 100 100" width="64" height="64">
          {[0, 72, 144, 216, 288].map((deg) => (
            <g key={deg} transform={`rotate(${deg})`}>
              <path
                d="M0,-39 C7,-35 9,-25 0,-19 C-9,-25 -7,-35 0,-39 Z"
                fill="var(--cursor-primary)"
                fillOpacity="0.28"
                stroke="var(--cursor-primary)"
                strokeWidth="1.5"
              />
              <circle cx="0" cy="-42" r="1.4" fill="var(--cursor-secondary, #fb7185)" />
            </g>
          ))}
          <circle
            cx="0"
            cy="0"
            r="17"
            fill="none"
            stroke="var(--cursor-secondary, #fb7185)"
            strokeOpacity="0.55"
            strokeWidth="1.2"
            strokeDasharray="4 5"
          />
        </svg>
      );

    case 'cyber-reticle':
      return (
        <svg viewBox="-50 -50 100 100" width="64" height="64">
          {/* Corner HUD targeting brackets */}
          {[0, 90, 180, 270].map((deg) => (
            <g key={deg} transform={`rotate(${deg})`}>
              <path
                d="M18,-32 L32,-32 L32,-18"
                fill="none"
                stroke="var(--cursor-primary)"
                strokeWidth="2.4"
                strokeLinecap="square"
              />
              <line
                x1="0"
                y1="-39"
                x2="0"
                y2="-30"
                stroke="var(--cursor-secondary, #ff2a85)"
                strokeWidth="2"
              />
            </g>
          ))}
          <circle
            cx="0"
            cy="0"
            r="22"
            fill="none"
            stroke="var(--cursor-secondary, #ff2a85)"
            strokeOpacity="0.72"
            strokeWidth="1.4"
            strokeDasharray="8 6"
          />
        </svg>
      );

    case 'solar-eclipse':
      return (
        <svg viewBox="-50 -50 100 100" width="66" height="66">
          <defs>
            <linearGradient id="solar-corona-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="var(--cursor-primary)" />
              <stop offset="100%" stopColor="var(--cursor-secondary, #fb7185)" />
            </linearGradient>
          </defs>
          <circle
            cx="0"
            cy="0"
            r="30"
            fill="none"
            stroke="url(#solar-corona-grad)"
            strokeWidth="2.4"
          />
          <circle
            cx="0"
            cy="0"
            r="23"
            fill="none"
            stroke="var(--cursor-primary)"
            strokeOpacity="0.5"
            strokeWidth="1.2"
            strokeDasharray="18 8"
          />
          {Array.from({ length: 12 }).map((_, i) => {
            const deg = i * 30;
            const len = i % 3 === 0 ? 43 : 38;
            return (
              <line
                key={deg}
                x1="0"
                y1="-33"
                x2="0"
                y2={-len}
                stroke={i % 2 === 0 ? 'var(--cursor-primary)' : 'var(--cursor-secondary, #fb7185)'}
                strokeWidth={i % 3 === 0 ? '2' : '1.3'}
                strokeLinecap="round"
                transform={`rotate(${deg})`}
              />
            );
          })}
        </svg>
      );

    case 'halftone-crescent':
    default:
      return (
        <svg viewBox="-50 -50 100 100" width="60" height="60">
          {dots.map((d, idx) => (
            <circle
              key={idx}
              cx={d.x}
              cy={d.y}
              r={d.r}
              fill="var(--cursor-primary)"
              fillOpacity={d.opacity}
            />
          ))}
        </svg>
      );
  }
}

export const MouseCursorOverlay: React.FC<MouseCursorOverlayProps> = React.memo(({
  enabled,
  cursorVariant,
  themeId,
}) => {
  const [isFinePointer, setIsFinePointer] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(hover: hover) and (pointer: fine)').matches
      : false
  );

  const dots = useMemo(() => generateHalftoneCrescentDots(), []);
  const ringSvg = useMemo(
    () => renderCursorRingSvg(cursorVariant, dots),
    [cursorVariant, dots]
  );

  const auraRef = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const centerRef = useRef<HTMLDivElement | null>(null);
  const rippleLayerRef = useRef<HTMLDivElement | null>(null);
  const touchLayerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)');
    const onChange = () => setIsFinePointer(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const active = enabled && isFinePointer;
    document.documentElement.classList.toggle('custom-cursor-active', active);
    return () => {
      document.documentElement.classList.remove('custom-cursor-active');
    };
  }, [enabled, isFinePointer]);

  // Mouse cursor tracking + Universal Touch EFX for non-mouse / hybrid users
  useEffect(() => {
    if (!enabled) return;

    let visible = false;
    let targetX = -200;
    let targetY = -200;
    let ringX = -200;
    let ringY = -200;
    let auraX = -200;
    let auraY = -200;
    let prevX = -200;
    let prevY = -200;
    let angle = 0;
    let currentScale = 1;
    let targetScale = 1;
    let isPressed = false;
    let hoverMode: 'default' | 'interactive' | 'text' = 'default';
    let lastHoverTarget: EventTarget | null = null;
    let lastTime = performance.now();
    let lastMoveTime = 0;
    let rafId = 0;

    // Active touch/pen contacts map for multi-touch halos & trails
    const touchContacts = new Map<
      number,
      {
        halo: HTMLDivElement;
        lastX: number;
        lastY: number;
        lastTrailAt: number;
        lastTrailX: number;
        lastTrailY: number;
      }
    >();

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const setVisibility = (show: boolean) => {
      if (visible === show) return;
      visible = show;
      const op = show ? '1' : '0';
      if (auraRef.current) auraRef.current.style.opacity = op;
      if (ringRef.current) ringRef.current.style.opacity = op;
      if (centerRef.current) centerRef.current.style.opacity = op;
      if (!show) stopLoop();
    };

    const updateCenterDot = () => {
      const el = centerRef.current;
      if (!el) return;
      const centerScale = isPressed ? 0.75 : hoverMode === 'interactive' ? 1.38 : 1;
      el.style.transform = `translate3d(${targetX}px, ${targetY}px, 0) translate(-50%, -50%) scale(${centerScale})`;
    };

    const ensureLoopRunning = () => {
      if (!rafId && visible && isFinePointer) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    const applyFinePointerCoords = (x: number, y: number) => {
      targetX = x;
      targetY = y;
      lastMoveTime = performance.now();
      if (!visible) {
        ringX = targetX;
        ringY = targetY;
        auraX = targetX;
        auraY = targetY;
        prevX = targetX;
        prevY = targetY;
        setVisibility(true);
        if (ringRef.current) {
          ringRef.current.style.transform = `translate3d(${ringX}px, ${ringY}px, 0) translate(-50%, -50%) rotate(${angle.toFixed(1)}deg) scale(${currentScale.toFixed(3)})`;
        }
        if (auraRef.current) {
          const auraScale = hoverMode === 'interactive' ? 1.24 : isPressed ? 0.9 : 1;
          auraRef.current.style.transform = `translate3d(${auraX}px, ${auraY}px, 0) translate(-50%, -50%) scale(${auraScale})`;
        }
      }
      // Zero-lag direct GPU update for the primary precision cursor dot
      updateCenterDot();
      ensureLoopRunning();
    };

    const detectHoverMode = (el: EventTarget | null): 'default' | 'interactive' | 'text' => {
      if (!(el instanceof Element)) return 'default';
      if (el.closest('iframe')) {
        setVisibility(false);
        return 'default';
      }
      if (
        el.closest(
          'button, a, select, [role="button"], [role="tab"], .sidebar-file-item, .editor-tab, .theme-option-card, .lang-card, .palette-item, .workspace-resizer, .io-divider, .ai-issue-card'
        )
      ) {
        return 'interactive';
      }
      if (
        el.closest('.cm-editor, .monaco-editor, textarea, input[type="text"], .programiz-terminal')
      ) {
        return 'text';
      }
      return 'default';
    };

    const spawnTouchBurst = (x: number, y: number, isRelease = false) => {
      const layer = touchLayerRef.current;
      if (!layer) return;

      // Expanding primary + secondary shockwave ring
      const ripple = document.createElement('span');
      ripple.className = isRelease ? 'touch-tap-ripple is-release' : 'touch-tap-ripple';
      ripple.style.left = `${x}px`;
      ripple.style.top = `${y}px`;
      layer.appendChild(ripple);
      setTimeout(() => ripple.remove(), isRelease ? 380 : 520);

      if (isRelease) return;

      // Radial burst sparks/petals
      const count = cursorVariant === 'sakura-petal' ? 6 : 7;
      for (let i = 0; i < count; i++) {
        const spark = document.createElement('span');
        spark.className = `touch-burst-spark variant-${cursorVariant}`;
        const theta = ((Math.PI * 2) / count) * i + (Math.random() - 0.5) * 0.45;
        const dist = 24 + Math.random() * 24;
        spark.style.left = `${x}px`;
        spark.style.top = `${y}px`;
        spark.style.setProperty('--tx', `${(Math.cos(theta) * dist).toFixed(1)}px`);
        spark.style.setProperty('--ty', `${(Math.sin(theta) * dist).toFixed(1)}px`);
        spark.style.setProperty('--rot', `${Math.round((theta * 180) / Math.PI)}deg`);
        layer.appendChild(spark);
        setTimeout(() => spark.remove(), 480);
      }
    };

    const spawnTouchTrail = (x: number, y: number) => {
      const layer = touchLayerRef.current;
      if (!layer) return;
      if (layer.childElementCount > 45) return; // cap DOM nodes during fast swipes

      const mote = document.createElement('span');
      mote.className = `touch-trail-mote variant-${cursorVariant}`;
      mote.style.left = `${x}px`;
      mote.style.top = `${y}px`;
      layer.appendChild(mote);
      setTimeout(() => mote.remove(), 420);
    };

    const isTouchLike = (e: PointerEvent) =>
      e.pointerType === 'touch' || e.pointerType === 'pen';

    const onPointerRawUpdate = (e: PointerEvent) => {
      if (!isFinePointer || isTouchLike(e)) return;
      if (e.clientX === 0 && e.clientY === 0) return;
      if (lastHoverTarget instanceof Element && lastHoverTarget.closest('iframe')) return;
      applyFinePointerCoords(e.clientX, e.clientY);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (isTouchLike(e)) {
        const contact = touchContacts.get(e.pointerId);
        if (contact && (e.clientX !== 0 || e.clientY !== 0)) {
          contact.lastX = e.clientX;
          contact.lastY = e.clientY;
          contact.halo.style.setProperty('--hx', `${e.clientX}px`);
          contact.halo.style.setProperty('--hy', `${e.clientY}px`);
          const now = performance.now();
          const moved = Math.hypot(
            e.clientX - contact.lastTrailX,
            e.clientY - contact.lastTrailY
          );
          if (now - contact.lastTrailAt > 26 && moved > 10) {
            contact.lastTrailAt = now;
            contact.lastTrailX = e.clientX;
            contact.lastTrailY = e.clientY;
            spawnTouchTrail(e.clientX, e.clientY);
          }
        }
        return;
      }

      if (!isFinePointer) return;
      if (e.target !== lastHoverTarget) {
        lastHoverTarget = e.target;
        hoverMode = detectHoverMode(e.target);
      }
      if (e.target instanceof Element && e.target.closest('iframe')) {
        return;
      }
      applyFinePointerCoords(e.clientX, e.clientY);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest('iframe')) return;

      if (isTouchLike(e)) {
        // Hide fine mouse cursor on touch interaction
        if (visible) setVisibility(false);

        spawnTouchBurst(e.clientX, e.clientY, false);
        const layer = touchLayerRef.current;
        if (layer) {
          const existing = touchContacts.get(e.pointerId);
          if (existing) existing.halo.remove();

          const halo = document.createElement('div');
          halo.className = `touch-contact-halo variant-${cursorVariant}`;
          halo.style.setProperty('--hx', `${e.clientX}px`);
          halo.style.setProperty('--hy', `${e.clientY}px`);
          layer.appendChild(halo);
          touchContacts.set(e.pointerId, {
            halo,
            lastX: e.clientX,
            lastY: e.clientY,
            lastTrailAt: performance.now(),
            lastTrailX: e.clientX,
            lastTrailY: e.clientY,
          });
        }
        return;
      }

      if (!isFinePointer) return;
      isPressed = true;
      applyFinePointerCoords(e.clientX, e.clientY);

      if (rippleLayerRef.current) {
        const ripple = document.createElement('span');
        ripple.className = `cursor-click-ripple variant-${cursorVariant}`;
        ripple.style.left = `${e.clientX}px`;
        ripple.style.top = `${e.clientY}px`;
        rippleLayerRef.current.appendChild(ripple);
        setTimeout(() => ripple.remove(), 420);
      }
    };

    const onPointerUpOrCancel = (e: PointerEvent) => {
      if (isTouchLike(e)) {
        const contact = touchContacts.get(e.pointerId);
        const hasEventCoords = e.clientX !== 0 || e.clientY !== 0;
        const releaseX = hasEventCoords ? e.clientX : contact?.lastX ?? -200;
        const releaseY = hasEventCoords ? e.clientY : contact?.lastY ?? -200;

        if (contact) {
          contact.halo.style.setProperty('--hx', `${releaseX}px`);
          contact.halo.style.setProperty('--hy', `${releaseY}px`);
          contact.halo.classList.add('is-leaving');
          const el = contact.halo;
          setTimeout(() => el.remove(), 220);
          touchContacts.delete(e.pointerId);
        }
        if (releaseX > 0 || releaseY > 0) {
          spawnTouchBurst(releaseX, releaseY, true);
        }
        return;
      }
      isPressed = false;
      if (visible && isFinePointer) {
        updateCenterDot();
        ensureLoopRunning();
      }
    };

    const clearAllTouchContacts = () => {
      touchContacts.forEach((c) => c.halo.remove());
      touchContacts.clear();
    };

    const onPointerLeave = () => {
      lastHoverTarget = null;
      setVisibility(false);
    };

    const tick = (now: number) => {
      rafId = 0;
      if (!visible || !isFinePointer) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const vx = targetX - prevX;
      const vy = targetY - prevY;
      const speed = Math.min(60, Math.hypot(vx, vy));
      prevX = targetX;
      prevY = targetY;

      // Tight, frame-rate-independent exponential follow for low-latency trailing ring & aura
      const ringLerp = 1 - Math.exp(-38 * dt);
      const auraLerp = 1 - Math.exp(-22 * dt);
      const scaleLerp = 1 - Math.exp(-28 * dt);

      ringX += (targetX - ringX) * ringLerp;
      ringY += (targetY - ringY) * ringLerp;
      auraX += (targetX - auraX) * auraLerp;
      auraY += (targetY - auraY) * auraLerp;

      const spinFactor =
        cursorVariant === 'cyber-reticle'
          ? 90
          : cursorVariant === 'sakura-petal'
          ? 65
          : cursorVariant === 'solar-eclipse'
          ? 85
          : 125;
      const baseSpin = hoverMode === 'interactive' ? spinFactor * 1.75 : spinFactor;
      angle = (angle + dt * (baseSpin + speed * 4.2)) % 360;

      const baseScale =
        hoverMode === 'interactive' ? 1.28 : hoverMode === 'text' ? 0.82 : 1;
      targetScale = isPressed ? baseScale * 0.76 : baseScale;
      currentScale += (targetScale - currentScale) * scaleLerp;

      const isSettled =
        Math.abs(targetX - ringX) < 0.08 &&
        Math.abs(targetY - ringY) < 0.08 &&
        Math.abs(targetX - auraX) < 0.15 &&
        Math.abs(targetY - auraY) < 0.15 &&
        Math.abs(targetScale - currentScale) < 0.003 &&
        now - lastMoveTime > 110;

      if (isSettled) {
        ringX = targetX;
        ringY = targetY;
        auraX = targetX;
        auraY = targetY;
        currentScale = targetScale;
      }

      if (ringRef.current) {
        ringRef.current.style.transform = `translate3d(${ringX.toFixed(2)}px, ${ringY.toFixed(2)}px, 0) translate(-50%, -50%) rotate(${angle.toFixed(2)}deg) scale(${currentScale.toFixed(3)})`;
      }

      if (auraRef.current) {
        const auraScale = hoverMode === 'interactive' ? 1.24 : isPressed ? 0.9 : 1;
        auraRef.current.style.transform = `translate3d(${auraX.toFixed(2)}px, ${auraY.toFixed(2)}px, 0) translate(-50%, -50%) scale(${auraScale})`;
      }

      // Pause rAF completely once settled so idle cursor burns 0 CPU/GPU
      if (!isSettled) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const supportsRawUpdate = 'onpointerrawupdate' in window;
    if (supportsRawUpdate) {
      window.addEventListener('pointerrawupdate', onPointerRawUpdate as EventListener, {
        passive: true,
        capture: true,
      });
    }
    window.addEventListener('pointermove', onPointerMove, { passive: true, capture: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
    window.addEventListener('pointerup', onPointerUpOrCancel, { passive: true, capture: true });
    window.addEventListener('pointercancel', onPointerUpOrCancel, { passive: true, capture: true });
    window.addEventListener('blur', clearAllTouchContacts);
    document.addEventListener('mouseleave', onPointerLeave);

    return () => {
      stopLoop();
      if (supportsRawUpdate) {
        window.removeEventListener('pointerrawupdate', onPointerRawUpdate as EventListener, {
          capture: true,
        });
      }
      window.removeEventListener('pointermove', onPointerMove, { capture: true });
      window.removeEventListener('pointerdown', onPointerDown, { capture: true });
      window.removeEventListener('pointerup', onPointerUpOrCancel, { capture: true });
      window.removeEventListener('pointercancel', onPointerUpOrCancel, { capture: true });
      window.removeEventListener('blur', clearAllTouchContacts);
      document.removeEventListener('mouseleave', onPointerLeave);
      clearAllTouchContacts();
    };
  }, [enabled, isFinePointer, cursorVariant]);

  if (!enabled) return null;

  return (
    <div
      className={`mouse-overlay-root cursor-variant-${cursorVariant} theme-${themeId}`}
      aria-hidden="true"
    >
      {isFinePointer && (
        <>
          {/* Overlay Animation 1: Smooth Ambient Theme Glow Aura */}
          <div ref={auraRef} className="cursor-aura-overlay" />

          {/* Overlay Animation 2: Bespoke Theme Cursor Ring */}
          <div ref={ringRef} className={`cursor-halftone-ring variant-${cursorVariant}`}>
            {ringSvg}
          </div>

          {/* Exact Precision Centre Point */}
          <div ref={centerRef} className={`cursor-center-dot variant-${cursorVariant}`} />

          {/* Mouse Click Pulse Ripples */}
          <div ref={rippleLayerRef} className="cursor-ripple-layer" />
        </>
      )}

      {/* Touch EFX Layer for non-mouse & hybrid touch/pen users */}
      <div ref={touchLayerRef} className="touch-efx-layer" />
    </div>
  );
});

MouseCursorOverlay.displayName = 'MouseCursorOverlay';
