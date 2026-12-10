"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Gauge, Palette, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { EASE_SILK } from "@/lib/motion";
import { THEMES, THEME_LIST, type ThemeId } from "@/lib/themes/tokens";

interface ThemePickerProps {
  themeId: ThemeId;
  performanceMode: boolean;
  autoDegraded: boolean;
  onSelectTheme: (theme: ThemeId) => void;
  onTogglePerformance: (enabled: boolean) => void;
}

export function ThemePicker({
  themeId,
  performanceMode,
  autoDegraded,
  onSelectTheme,
  onTogglePerformance,
}: ThemePickerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const active = THEMES[themeId];

  useEffect(() => {
    if (!open) return;

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };

    window.addEventListener("keydown", handleKey);
    window.addEventListener("mousedown", handleClickOutside);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("mousedown", handleClickOutside);
    };
  }, [open]);

  const animatedThemes = THEME_LIST.filter((t) => t.animated);
  const staticThemes = THEME_LIST.filter((t) => !t.animated);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={`Theme: ${active.name}`}
        className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-elevated px-2.5 py-1.5 text-xs font-medium text-text transition duration-200 hover:-translate-y-0.5 hover:border-accent/60 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <Palette className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
        <span className="hidden md:inline">{active.name}</span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label="Theme and performance settings"
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.97 }}
            transition={{ duration: 0.36, ease: EASE_SILK }}
            className="absolute right-0 top-full z-50 mt-2 w-80 origin-top-right rounded-xl border border-border bg-surface p-3 shadow-2xl backdrop-blur-xl"
          >
            <div className="mb-2 flex items-center justify-between border-b border-border pb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                Themes (10)
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={performanceMode}
                onClick={() => onTogglePerformance(!performanceMode)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  performanceMode
                    ? "border-accent bg-accent/15 text-accent"
                    : "border-border bg-surface-elevated text-text-muted hover:text-text"
                }`}
                title="Disable animated backgrounds and pointer trails"
              >
                <Gauge className="h-3 w-3" aria-hidden="true" />
                Perf mode {performanceMode ? "ON" : "OFF"}
              </button>
            </div>

            {autoDegraded && !performanceMode && (
              <div className="mb-2 rounded-md border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-[11px] text-warning">
                Switched to lighter static backdrop after frame rate dropped below 45fps.
              </div>
            )}

            <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
              <div>
                <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                  <Sparkles className="h-3 w-3 text-accent" aria-hidden="true" />
                  Animated Backgrounds
                </div>
                <div className="space-y-1">
                  {animatedThemes.map((item) => (
                    <motion.button
                      key={item.id}
                      type="button"
                      whileHover={{ x: 2 }}
                      whileTap={{ scale: 0.985 }}
                      onClick={() => {
                        onSelectTheme(item.id);
                        setOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        item.id === themeId
                          ? "bg-accent/15 text-text"
                          : "text-text hover:bg-surface-elevated"
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className="h-4 w-4 shrink-0 rounded-full border border-border"
                          style={{
                            background: `linear-gradient(135deg, ${item.colors.bg}, ${item.colors.accent})`,
                          }}
                        />
                        <div>
                          <div className="text-xs font-semibold">{item.name}</div>
                          <div className="text-[11px] text-text-muted">
                            {item.description}
                          </div>
                        </div>
                      </div>
                      {item.id === themeId && (
                        <Check className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                      )}
                    </motion.button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                  Static Themes
                </div>
                <div className="space-y-1">
                  {staticThemes.map((item) => (
                    <motion.button
                      key={item.id}
                      type="button"
                      whileHover={{ x: 2 }}
                      whileTap={{ scale: 0.985 }}
                      onClick={() => {
                        onSelectTheme(item.id);
                        setOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        item.id === themeId
                          ? "bg-accent/15 text-text"
                          : "text-text hover:bg-surface-elevated"
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className="h-4 w-4 shrink-0 rounded-full border border-border"
                          style={{
                            background: `linear-gradient(135deg, ${item.colors.bg}, ${item.colors.accent})`,
                          }}
                        />
                        <div>
                          <div className="text-xs font-semibold">{item.name}</div>
                          <div className="text-[11px] text-text-muted">
                            {item.description}
                          </div>
                        </div>
                      </div>
                      {item.id === themeId && (
                        <Check className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                      )}
                    </motion.button>
                  ))}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
