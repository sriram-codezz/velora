"use client";

import { useEffect, useRef, useState } from "react";
import { type BackgroundKind, THEMES, type ThemeId } from "@/lib/themes/tokens";

interface ThemeBackgroundProps {
  themeId: ThemeId;
  performanceMode: boolean;
  autoDegraded: boolean;
  onAutoDegrade: () => void;
}

function getFragmentShader(kind: "liquid-glass" | "aurora" | "synthwave-grid"): string {
  if (kind === "liquid-glass") {
    return `
      precision mediump float;
      uniform float uTime;
      uniform vec2 uRes;
      uniform vec2 uMouse;

      void main() {
        vec2 uv = gl_FragCoord.xy / uRes;
        vec2 m = (uMouse - 0.5) * 0.25;
        vec2 p = uv + m;

        float b1 = smoothstep(0.55, 0.05, length(p - vec2(0.28 + 0.14 * sin(uTime * 0.35), 0.35 + 0.12 * cos(uTime * 0.28))));
        float b2 = smoothstep(0.58, 0.05, length(p - vec2(0.72 + 0.12 * cos(uTime * 0.31), 0.62 + 0.14 * sin(uTime * 0.25))));
        float b3 = smoothstep(0.52, 0.05, length(p - vec2(0.50 + 0.16 * sin(uTime * 0.22 + 1.5), 0.22 + 0.12 * cos(uTime * 0.37))));

        vec3 base = vec3(0.03, 0.05, 0.09);
        vec3 col = base
          + b1 * vec3(0.10, 0.45, 0.78)
          + b2 * vec3(0.42, 0.18, 0.68)
          + b3 * vec3(0.08, 0.62, 0.58);

        gl_FragColor = vec4(col, 1.0);
      }
    `;
  }

  if (kind === "aurora") {
    return `
      precision mediump float;
      uniform float uTime;
      uniform vec2 uRes;
      uniform vec2 uMouse;

      void main() {
        vec2 uv = gl_FragCoord.xy / uRes;
        float wave1 = sin(uv.x * 5.0 + uTime * 0.45 + uMouse.x * 1.5) * 0.14;
        float wave2 = cos(uv.x * 7.5 - uTime * 0.35 + uMouse.y * 1.2) * 0.10;

        float band1 = exp(-abs(uv.y - (0.62 + wave1)) * 7.0);
        float band2 = exp(-abs(uv.y - (0.45 + wave2)) * 8.5);

        vec3 sky = mix(vec3(0.015, 0.05, 0.07), vec3(0.03, 0.10, 0.12), uv.y);
        vec3 col = sky
          + band1 * vec3(0.12, 0.80, 0.55) * 0.75
          + band2 * vec3(0.45, 0.25, 0.85) * 0.60;

        gl_FragColor = vec4(col, 1.0);
      }
    `;
  }

  return `
    precision mediump float;
    uniform float uTime;
    uniform vec2 uRes;
    uniform vec2 uMouse;

    void main() {
      vec2 uv = gl_FragCoord.xy / uRes;
      float horizon = 0.54 + (uMouse.y - 0.5) * 0.04;
      vec3 sky = mix(vec3(0.08, 0.02, 0.16), vec3(0.38, 0.07, 0.32), smoothstep(1.0, horizon, uv.y));

      vec2 sunPos = vec2(0.5 + (uMouse.x - 0.5) * 0.06, horizon + 0.17);
      float sunDist = length((uv - sunPos) * vec2(uRes.x / uRes.y, 1.0));
      float sunMask = smoothstep(0.19, 0.185, sunDist) * step(horizon, uv.y);
      float stripes = step(0.25, fract(uv.y * 28.0 - uTime * 0.35));
      vec3 sunCol = mix(vec3(0.98, 0.35, 0.60), vec3(1.0, 0.82, 0.25), smoothstep(horizon, horizon + 0.32, uv.y));
      vec3 col = mix(sky, sunCol, sunMask * mix(0.35, 1.0, stripes));

      if (uv.y < horizon) {
        float depth = 0.22 / max(0.015, horizon - uv.y);
        float gx = (uv.x - 0.5) * depth + (uMouse.x - 0.5) * 0.4;
        float gz = depth + uTime * 1.4;
        float lineX = smoothstep(0.92, 0.99, abs(sin(gx * 3.14159)));
        float lineZ = smoothstep(0.92, 0.99, abs(sin(gz * 3.14159)));
        float grid = max(lineX, lineZ) * smoothstep(0.0, 0.35, horizon - uv.y);
        vec3 ground = vec3(0.05, 0.02, 0.11) + grid * vec3(0.92, 0.28, 0.72) * 0.85;
        col = ground;
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `;
}

function getVertexShader(): string {
  return `
    attribute vec2 position;
    void main() {
      gl_Position = vec4(position, 0.0, 1.0);
    }
  `;
}

function isWebGLKind(
  kind: BackgroundKind,
): kind is "liquid-glass" | "aurora" | "synthwave-grid" {
  return (
    kind === "liquid-glass" ||
    kind === "aurora" ||
    kind === "synthwave-grid"
  );
}

export function ThemeBackground({
  themeId,
  performanceMode,
  autoDegraded,
  onAutoDegrade,
}: ThemeBackgroundProps) {
  const theme = THEMES[themeId];
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const listener = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  useEffect(() => {
    setWebglFailed(false);
  }, [themeId]);

  const shouldAnimate =
    theme.animated &&
    !performanceMode &&
    !autoDegraded &&
    !reducedMotion &&
    !webglFailed;

  const showAmbientAura =
    !theme.animated &&
    theme.motionIntensity !== "none" &&
    !performanceMode &&
    !autoDegraded &&
    !reducedMotion;

  useEffect(() => {
    if (!shouldAnimate || !canvasRef.current) return;

    const canvas = canvasRef.current;
    let rafId = 0;
    let disposed = false;
    let paused = document.hidden;
    let lastInteraction = performance.now();
    const mouse = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };

    let fpsStart = performance.now();
    let fpsFrames = 0;
    let fpsChecked = false;

    const onPointerMove = (e: PointerEvent) => {
      mouse.tx = e.clientX / Math.max(1, window.innerWidth);
      mouse.ty = 1 - e.clientY / Math.max(1, window.innerHeight);
      lastInteraction = performance.now();
    };

    const onActivity = () => {
      lastInteraction = performance.now();
    };

    const onVisibility = () => {
      paused = document.hidden;
      if (!paused) {
        fpsStart = performance.now();
        fpsFrames = 0;
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("keydown", onActivity, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);

    let cleanupScene: (() => void) | undefined;

    const start = async () => {
      const kind = theme.background;

      if (isWebGLKind(kind)) {
        try {
          const { Renderer, Program, Mesh, Triangle } = await import("ogl");
          if (disposed) return;

          const dpr = Math.min(0.65, (window.devicePixelRatio || 1) * 0.6);
          const renderer = new Renderer({
            canvas,
            dpr,
            alpha: false,
            antialias: false,
            powerPreference: "low-power",
          });

          const gl = renderer.gl;
          const geometry = new Triangle(gl);
          const program = new Program(gl, {
            vertex: getVertexShader(),
            fragment: getFragmentShader(kind),
            uniforms: {
              uTime: { value: 0 },
              uRes: { value: [gl.canvas.width, gl.canvas.height] },
              uMouse: { value: [0.5, 0.5] },
            },
          });
          const mesh = new Mesh(gl, { geometry, program });

          const resize = () => {
            if (disposed) return;
            renderer.setSize(window.innerWidth, window.innerHeight);
            program.uniforms.uRes.value = [gl.canvas.width, gl.canvas.height];
          };
          resize();
          window.addEventListener("resize", resize, { passive: true });

          const renderLoop = (now: number) => {
            if (disposed) return;
            rafId = requestAnimationFrame(renderLoop);

            if (paused || now - lastInteraction > 25_000) return;

            if (!fpsChecked) {
              fpsFrames++;
              const elapsed = now - fpsStart;
              if (elapsed >= 2_000) {
                fpsChecked = true;
                const fps = (fpsFrames * 1000) / elapsed;
                if (fps < 45) {
                  onAutoDegrade();
                  return;
                }
              }
            }

            mouse.x += (mouse.tx - mouse.x) * 0.06;
            mouse.y += (mouse.ty - mouse.y) * 0.06;
            program.uniforms.uTime.value = now * 0.001;
            program.uniforms.uMouse.value = [mouse.x, mouse.y];
            renderer.render({ scene: mesh });
          };

          rafId = requestAnimationFrame(renderLoop);
          cleanupScene = () => {
            window.removeEventListener("resize", resize);
            gl.getExtension("WEBGL_lose_context")?.loseContext();
          };
          return;
        } catch {
          setWebglFailed(true);
          return;
        }
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const scale = 0.65;
      let width = 0;
      let height = 0;

      const resize2d = () => {
        width = Math.max(1, Math.floor(window.innerWidth * scale));
        height = Math.max(1, Math.floor(window.innerHeight * scale));
        canvas.width = width;
        canvas.height = height;
      };
      resize2d();
      window.addEventListener("resize", resize2d, { passive: true });

      if (kind === "nebula-drift") {
        const stars = Array.from({ length: 90 }, () => ({
          x: Math.random(),
          y: Math.random(),
          r: 0.6 + Math.random() * 1.6,
          depth: 0.2 + Math.random() * 0.8,
          alpha: 0.35 + Math.random() * 0.6,
        }));

        const loop = (now: number) => {
          if (disposed) return;
          rafId = requestAnimationFrame(loop);
          if (paused || now - lastInteraction > 25_000) return;

          if (!fpsChecked) {
            fpsFrames++;
            const elapsed = now - fpsStart;
            if (elapsed >= 2_000) {
              fpsChecked = true;
              if ((fpsFrames * 1000) / elapsed < 45) {
                onAutoDegrade();
                return;
              }
            }
          }

          mouse.x += (mouse.tx - mouse.x) * 0.05;
          mouse.y += (mouse.ty - mouse.y) * 0.05;

          const grad = ctx.createRadialGradient(
            width * 0.5,
            height * 0.4,
            10,
            width * 0.5,
            height * 0.5,
            Math.max(width, height) * 0.75,
          );
          grad.addColorStop(0, "#171133");
          grad.addColorStop(1, "#050714");
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, width, height);

          for (const star of stars) {
            star.y = (star.y + 0.00025 * star.depth) % 1;
            const px =
              ((star.x + (mouse.x - 0.5) * 0.06 * star.depth + 1) % 1) * width;
            const py =
              ((star.y - (mouse.y - 0.5) * 0.06 * star.depth + 1) % 1) * height;
            ctx.fillStyle = `rgba(196, 181, 253, ${star.alpha})`;
            ctx.beginPath();
            ctx.arc(px, py, star.r, 0, Math.PI * 2);
            ctx.fill();
          }
        };
        rafId = requestAnimationFrame(loop);
      } else if (kind === "code-rain") {
        const glyphs = "01{}[]()<>=+-*/;:#$&";
        const colWidth = 14;
        let drops = Array.from(
          { length: Math.ceil(width / colWidth) },
          () => Math.random() * -40,
        );
        let lastFrame = 0;

        const loop = (now: number) => {
          if (disposed) return;
          rafId = requestAnimationFrame(loop);
          if (paused || now - lastInteraction > 25_000) return;

          if (!fpsChecked) {
            fpsFrames++;
            const elapsed = now - fpsStart;
            if (elapsed >= 2_000) {
              fpsChecked = true;
              if ((fpsFrames * 1000) / elapsed < 45) {
                onAutoDegrade();
                return;
              }
            }
          }

          if (now - lastFrame < 45) return;
          lastFrame = now;

          const needed = Math.ceil(width / colWidth);
          if (drops.length !== needed) {
            drops = Array.from({ length: needed }, () => Math.random() * -40);
          }

          ctx.fillStyle = "rgba(2, 11, 5, 0.22)";
          ctx.fillRect(0, 0, width, height);
          ctx.fillStyle = "rgba(34, 197, 94, 0.42)";
          ctx.font = "12px monospace";

          for (let i = 0; i < drops.length; i++) {
            const ch = glyphs[Math.floor(Math.random() * glyphs.length)];
            ctx.fillText(ch, i * colWidth, drops[i] * colWidth);
            if (drops[i] * colWidth > height && Math.random() > 0.96) {
              drops[i] = 0;
            }
            drops[i] += 0.85;
          }
        };
        rafId = requestAnimationFrame(loop);
      }

      cleanupScene = () => {
        window.removeEventListener("resize", resize2d);
      };
    };

    void start();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("keydown", onActivity);
      document.removeEventListener("visibilitychange", onVisibility);
      cleanupScene?.();
    };
  }, [shouldAnimate, theme.background, onAutoDegrade]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
    >
      {theme.animated && (
        <div
          className={`absolute inset-0 transition-opacity duration-500 theme-fallback-${theme.id}`}
        />
      )}

      {showAmbientAura && (
        <div className="ambient-orb-wrap">
          <div className="ambient-orb ambient-orb-a" />
          <div className="ambient-orb ambient-orb-b" />
        </div>
      )}

      {shouldAnimate && (
        <canvas
          ref={canvasRef}
          className="absolute inset-0 h-full w-full"
        />
      )}

      {theme.background === "retro-crt" && !performanceMode && !reducedMotion && (
        <div className="crt-scanlines absolute inset-0 opacity-35" />
      )}
    </div>
  );
}
