"use client";

interface VeloraLogoProps {
  variant?: "wordmark" | "mark";
  className?: string;
}

/**
 * Adaptive Velora brand logo. Uses pre-paint CSS `[data-theme]` switching
 * between dark-mode (luminous text) and light-mode (deep navy text) wordmarks
 * so there is zero flash across theme switches or SSR hydration.
 */
export function VeloraLogo({
  variant = "wordmark",
  className = "h-8 w-auto",
}: VeloraLogoProps) {
  if (variant === "mark") {
    return (
      <img
        src="/brand/velora-mark.png"
        alt="Velora"
        width={457}
        height={457}
        decoding="async"
        className={`select-none object-contain ${className}`}
      />
    );
  }

  return (
    <span className="inline-flex items-center select-none">
      <img
        src="/brand/velora-logo-dark.png"
        alt="Velora"
        width={889}
        height={365}
        decoding="async"
        className={`velora-brand-dark object-contain drop-shadow-[0_2px_10px_rgba(56,189,248,0.18)] ${className}`}
      />
      <img
        src="/brand/velora-logo-light.png"
        alt="Velora"
        width={889}
        height={365}
        decoding="async"
        className={`velora-brand-light object-contain ${className}`}
      />
    </span>
  );
}
