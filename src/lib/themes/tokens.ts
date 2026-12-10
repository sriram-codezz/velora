export type ThemeId =
  | "midnight-pro"
  | "paper-light"
  | "liquid-glass"
  | "aurora"
  | "synthwave-grid"
  | "nebula-drift"
  | "code-rain"
  | "retro-crt"
  | "sakura-pastel"
  | "high-contrast";

export type BackgroundKind =
  | "none"
  | "liquid-glass"
  | "aurora"
  | "synthwave-grid"
  | "nebula-drift"
  | "code-rain"
  | "retro-crt";

export interface ThemeTokens {
  id: ThemeId;
  name: string;
  description: string;
  isDark: boolean;
  animated: boolean;
  background: BackgroundKind;
  cursor: {
    file: string;
    hotspotX: number;
    hotspotY: number;
    trailColor: string;
  };
  glass: {
    enabled: boolean;
    blurPx: number;
    saturatePct: number;
    refraction: boolean;
    surfaceAlpha: number;
  };
  motionIntensity: "none" | "subtle" | "full";
  colors: {
    bg: string;
    surface: string;
    surfaceElevated: string;
    border: string;
    text: string;
    textMuted: string;
    accent: string;
    accentFg: string;
    success: string;
    warning: string;
    error: string;
  };
  syntax: {
    keyword: string;
    string: string;
    number: string;
    comment: string;
    function: string;
    type: string;
    operator: string;
    variable: string;
  };
}

export const THEMES: Record<ThemeId, ThemeTokens> = {
  "midnight-pro": {
    id: "midnight-pro",
    name: "Midnight Pro",
    description: "Deep navy IDE workspace with crisp cyan contrast",
    isDark: true,
    animated: false,
    background: "none",
    cursor: {
      file: "/cursors/midnight-pro.svg",
      hotspotX: 4,
      hotspotY: 4,
      trailColor: "#38bdf8",
    },
    glass: {
      enabled: false,
      blurPx: 0,
      saturatePct: 100,
      refraction: false,
      surfaceAlpha: 1,
    },
    motionIntensity: "subtle",
    colors: {
      bg: "#090d16",
      surface: "#0f1624",
      surfaceElevated: "#162033",
      border: "#22304a",
      text: "#e6edf7",
      textMuted: "#94a6c4",
      accent: "#38bdf8",
      accentFg: "#04121d",
      success: "#34d399",
      warning: "#fbbf24",
      error: "#f87171",
    },
    syntax: {
      keyword: "#c084fc",
      string: "#34d399",
      number: "#fbbf24",
      comment: "#7a8aa6",
      function: "#38bdf8",
      type: "#60a5fa",
      operator: "#94a3b8",
      variable: "#e2e8f0",
    },
  },
  "liquid-glass": {
    id: "liquid-glass",
    name: "Liquid Glass",
    description: "Slow colour blobs refracted through frosted glass panels",
    isDark: true,
    animated: true,
    background: "liquid-glass",
    cursor: {
      file: "/cursors/liquid-glass.svg",
      hotspotX: 16,
      hotspotY: 16,
      trailColor: "#7dd3fc",
    },
    glass: {
      enabled: true,
      blurPx: 20,
      saturatePct: 160,
      refraction: true,
      surfaceAlpha: 0.72,
    },
    motionIntensity: "full",
    colors: {
      bg: "#070b14",
      surface: "rgba(15, 23, 42, 0.76)",
      surfaceElevated: "rgba(30, 41, 59, 0.82)",
      border: "rgba(148, 163, 184, 0.28)",
      text: "#f1f5f9",
      textMuted: "#cbd5e1",
      accent: "#7dd3fc",
      accentFg: "#082f49",
      success: "#4ade80",
      warning: "#fcd34d",
      error: "#fb7185",
    },
    syntax: {
      keyword: "#e879f9",
      string: "#4ade80",
      number: "#fcd34d",
      comment: "#94a3b8",
      function: "#7dd3fc",
      type: "#93c5fd",
      operator: "#cbd5e1",
      variable: "#f8fafc",
    },
  },
  aurora: {
    id: "aurora",
    name: "Aurora",
    description: "WebGL shader ribbons of emerald and violet northern light",
    isDark: true,
    animated: true,
    background: "aurora",
    cursor: {
      file: "/cursors/aurora.svg",
      hotspotX: 16,
      hotspotY: 16,
      trailColor: "#34d399",
    },
    glass: {
      enabled: true,
      blurPx: 14,
      saturatePct: 135,
      refraction: false,
      surfaceAlpha: 0.84,
    },
    motionIntensity: "full",
    colors: {
      bg: "#041114",
      surface: "rgba(7, 23, 28, 0.86)",
      surfaceElevated: "rgba(14, 37, 44, 0.9)",
      border: "rgba(52, 211, 153, 0.26)",
      text: "#ecfdf5",
      textMuted: "#99d5c0",
      accent: "#34d399",
      accentFg: "#022c22",
      success: "#6ee7b7",
      warning: "#fde047",
      error: "#fb7185",
    },
    syntax: {
      keyword: "#c4b5fd",
      string: "#6ee7b7",
      number: "#fde047",
      comment: "#6ee7b7aa",
      function: "#34d399",
      type: "#67e8f9",
      operator: "#a7f3d0",
      variable: "#ecfdf5",
    },
  },
  "synthwave-grid": {
    id: "synthwave-grid",
    name: "Synthwave Grid",
    description: "Neon perspective grid scrolling toward a retro sunset",
    isDark: true,
    animated: true,
    background: "synthwave-grid",
    cursor: {
      file: "/cursors/synthwave-grid.svg",
      hotspotX: 16,
      hotspotY: 16,
      trailColor: "#f472b6",
    },
    glass: {
      enabled: true,
      blurPx: 12,
      saturatePct: 140,
      refraction: false,
      surfaceAlpha: 0.86,
    },
    motionIntensity: "full",
    colors: {
      bg: "#120721",
      surface: "rgba(22, 10, 42, 0.88)",
      surfaceElevated: "rgba(38, 16, 69, 0.92)",
      border: "rgba(244, 114, 182, 0.34)",
      text: "#fdf4ff",
      textMuted: "#d8b4fe",
      accent: "#f472b6",
      accentFg: "#2e0219",
      success: "#2dd4bf",
      warning: "#facc15",
      error: "#fb7185",
    },
    syntax: {
      keyword: "#f472b6",
      string: "#2dd4bf",
      number: "#facc15",
      comment: "#a78bfa",
      function: "#38bdf8",
      type: "#fb923c",
      operator: "#e879f9",
      variable: "#fdf4ff",
    },
  },
  "nebula-drift": {
    id: "nebula-drift",
    name: "Nebula Drift",
    description: "Interactive particle starfield with subtle mouse parallax",
    isDark: true,
    animated: true,
    background: "nebula-drift",
    cursor: {
      file: "/cursors/nebula-drift.svg",
      hotspotX: 6,
      hotspotY: 6,
      trailColor: "#a78bfa",
    },
    glass: {
      enabled: true,
      blurPx: 14,
      saturatePct: 130,
      refraction: false,
      surfaceAlpha: 0.86,
    },
    motionIntensity: "full",
    colors: {
      bg: "#050714",
      surface: "rgba(11, 15, 34, 0.86)",
      surfaceElevated: "rgba(20, 27, 58, 0.92)",
      border: "rgba(167, 139, 250, 0.28)",
      text: "#eef2ff",
      textMuted: "#a5b4fc",
      accent: "#a78bfa",
      accentFg: "#1e1b4b",
      success: "#34d399",
      warning: "#fbbf24",
      error: "#f87171",
    },
    syntax: {
      keyword: "#c084fc",
      string: "#67e8f9",
      number: "#fbbf24",
      comment: "#818cf8",
      function: "#a78bfa",
      type: "#60a5fa",
      operator: "#c7d2fe",
      variable: "#eef2ff",
    },
  },
  "code-rain": {
    id: "code-rain",
    name: "Code Rain",
    description: "Dimmed falling glyph columns behind crisp terminal panels",
    isDark: true,
    animated: true,
    background: "code-rain",
    cursor: {
      file: "/cursors/code-rain.svg",
      hotspotX: 8,
      hotspotY: 16,
      trailColor: "#22c55e",
    },
    glass: {
      enabled: true,
      blurPx: 10,
      saturatePct: 120,
      refraction: false,
      surfaceAlpha: 0.88,
    },
    motionIntensity: "full",
    colors: {
      bg: "#020b05",
      surface: "rgba(5, 19, 10, 0.89)",
      surfaceElevated: "rgba(10, 32, 17, 0.94)",
      border: "rgba(34, 197, 94, 0.3)",
      text: "#dcfce7",
      textMuted: "#86efac",
      accent: "#22c55e",
      accentFg: "#022c22",
      success: "#4ade80",
      warning: "#fde047",
      error: "#f87171",
    },
    syntax: {
      keyword: "#4ade80",
      string: "#a3e635",
      number: "#fde047",
      comment: "#4d7c5b",
      function: "#34d399",
      type: "#2dd4bf",
      operator: "#86efac",
      variable: "#dcfce7",
    },
  },
  "paper-light": {
    id: "paper-light",
    name: "Paper Light",
    description: "Warm off-white editorial surface with high-contrast ink accents",
    isDark: false,
    animated: false,
    background: "none",
    cursor: {
      file: "/cursors/paper-light.svg",
      hotspotX: 4,
      hotspotY: 28,
      trailColor: "#0284c7",
    },
    glass: {
      enabled: false,
      blurPx: 0,
      saturatePct: 100,
      refraction: false,
      surfaceAlpha: 1,
    },
    motionIntensity: "subtle",
    colors: {
      bg: "#f6f4ef",
      surface: "#ffffff",
      surfaceElevated: "#edeae2",
      border: "#d8d3c8",
      text: "#1c1917",
      textMuted: "#57534e",
      accent: "#0369a1",
      accentFg: "#ffffff",
      success: "#15803d",
      warning: "#b45309",
      error: "#dc2626",
    },
    syntax: {
      keyword: "#7c3aed",
      string: "#15803d",
      number: "#b45309",
      comment: "#78716c",
      function: "#0369a1",
      type: "#1d4ed8",
      operator: "#57534e",
      variable: "#1c1917",
    },
  },
  "retro-crt": {
    id: "retro-crt",
    name: "Retro CRT",
    description: "Amber phosphor monitor with subtle CRT scanline overlay",
    isDark: true,
    animated: false,
    background: "retro-crt",
    cursor: {
      file: "/cursors/retro-crt.svg",
      hotspotX: 4,
      hotspotY: 4,
      trailColor: "#f59e0b",
    },
    glass: {
      enabled: false,
      blurPx: 0,
      saturatePct: 100,
      refraction: false,
      surfaceAlpha: 1,
    },
    motionIntensity: "subtle",
    colors: {
      bg: "#120c04",
      surface: "#1a1106",
      surfaceElevated: "#261909",
      border: "#5c3b11",
      text: "#fde68a",
      textMuted: "#d99b38",
      accent: "#f59e0b",
      accentFg: "#1a1106",
      success: "#84cc16",
      warning: "#fbbf24",
      error: "#fb7185",
    },
    syntax: {
      keyword: "#fbbf24",
      string: "#a3e635",
      number: "#fb923c",
      comment: "#926222",
      function: "#fde68a",
      type: "#f59e0b",
      operator: "#d99b38",
      variable: "#fef3c7",
    },
  },
  "sakura-pastel": {
    id: "sakura-pastel",
    name: "Sakura Pastel",
    description: "Soft blossom pink and lilac light theme with readable plum ink",
    isDark: false,
    animated: false,
    background: "none",
    cursor: {
      file: "/cursors/sakura-pastel.svg",
      hotspotX: 6,
      hotspotY: 6,
      trailColor: "#db2777",
    },
    glass: {
      enabled: false,
      blurPx: 0,
      saturatePct: 100,
      refraction: false,
      surfaceAlpha: 1,
    },
    motionIntensity: "subtle",
    colors: {
      bg: "#fdf2f8",
      surface: "#fff9fc",
      surfaceElevated: "#fce7f3",
      border: "#f3c4dc",
      text: "#3b0764",
      textMuted: "#7e22ce",
      accent: "#db2777",
      accentFg: "#ffffff",
      success: "#15803d",
      warning: "#b45309",
      error: "#be123c",
    },
    syntax: {
      keyword: "#9333ea",
      string: "#047857",
      number: "#c2410c",
      comment: "#9d6ea8",
      function: "#be185d",
      type: "#6d28d9",
      operator: "#7e22ce",
      variable: "#3b0764",
    },
  },
  "high-contrast": {
    id: "high-contrast",
    name: "High Contrast",
    description: "Maximum-legibility black, white, and yellow accessibility theme",
    isDark: true,
    animated: false,
    background: "none",
    cursor: {
      file: "/cursors/high-contrast.svg",
      hotspotX: 4,
      hotspotY: 4,
      trailColor: "#facc15",
    },
    glass: {
      enabled: false,
      blurPx: 0,
      saturatePct: 100,
      refraction: false,
      surfaceAlpha: 1,
    },
    motionIntensity: "none",
    colors: {
      bg: "#000000",
      surface: "#000000",
      surfaceElevated: "#121212",
      border: "#ffffff",
      text: "#ffffff",
      textMuted: "#e5e5e5",
      accent: "#facc15",
      accentFg: "#000000",
      success: "#4ade80",
      warning: "#fde047",
      error: "#ff6b6b",
    },
    syntax: {
      keyword: "#facc15",
      string: "#4ade80",
      number: "#38bdf8",
      comment: "#d4d4d4",
      function: "#fde047",
      type: "#7dd3fc",
      operator: "#ffffff",
      variable: "#ffffff",
    },
  },
};

export const THEME_LIST: ThemeTokens[] = [
  THEMES["midnight-pro"],
  THEMES["liquid-glass"],
  THEMES["aurora"],
  THEMES["synthwave-grid"],
  THEMES["nebula-drift"],
  THEMES["code-rain"],
  THEMES["paper-light"],
  THEMES["retro-crt"],
  THEMES["sakura-pastel"],
  THEMES["high-contrast"],
];

export const DEFAULT_THEME_ID: ThemeId = "midnight-pro";

export function isValidThemeId(value: string): value is ThemeId {
  return Object.prototype.hasOwnProperty.call(THEMES, value);
}
