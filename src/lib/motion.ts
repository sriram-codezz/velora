export const EASE_SILK = [0.22, 1, 0.36, 1] as const;
export const EASE_GLIDE = [0.16, 1, 0.3, 1] as const;

export const SPRING_SILK = {
  type: "spring",
  stiffness: 260,
  damping: 30,
  mass: 0.9,
} as const;

export const SPRING_POPOVER = {
  type: "spring",
  stiffness: 320,
  damping: 32,
  mass: 0.8,
} as const;

export const PANEL_TRANSITION = {
  duration: 0.55,
  ease: EASE_SILK,
} as const;

export const TAB_TRANSITION = {
  duration: 0.36,
  ease: EASE_SILK,
} as const;
