import React, { useEffect, useState } from 'react';
import { Sparkles, Terminal, Zap } from 'lucide-react';
import { SocialLinksBar } from './SocialLinksBar';

interface StartupSplashProps {
  open: boolean;
  onFinish: () => void;
}

const BOOT_GLYPHS = ['{ }', 'scanf()', 'fn main()', '</>', 'λx.x', 'SELECT *', '0x2A', '=>'];

const BOOT_STEPS = [
  'Initializing 28 language toolchains & Cloud Sandbox...',
  'Mounting Programiz-style interactive PTY terminal...',
  'Syncing Velora AI Copilot & animated cursor themes...',
];

export const StartupSplash: React.FC<StartupSplashProps> = ({ open, onFinish }) => {
  const [exiting, setExiting] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    if (!open) return;
    setExiting(false);
    setStepIdx(0);

    const t1 = setTimeout(() => setStepIdx(1), 850);
    const t2 = setTimeout(() => setStepIdx(2), 1750);
    const tExit = setTimeout(() => setExiting(true), 2850);
    const tDone = setTimeout(() => onFinish(), 3350);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        setExiting(true);
        setTimeout(() => onFinish(), 320);
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(tExit);
      clearTimeout(tDone);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onFinish]);

  if (!open) return null;

  const handleSkip = () => {
    if (exiting) return;
    setExiting(true);
    setTimeout(() => onFinish(), 320);
  };

  return (
    <div
      className={`velora-splash-backdrop ${exiting ? 'is-exiting' : ''}`}
      onClick={handleSkip}
      role="dialog"
      aria-label="Velora Startup Animation"
    >
      {/* Animated cosmic peacock-cyan & gold aura backdrop */}
      <div className="velora-splash-nebula" aria-hidden="true" />

      {/* Floating code syntax constellation */}
      <div className="velora-splash-glyphs" aria-hidden="true">
        {BOOT_GLYPHS.map((g, i) => (
          <span
            key={g}
            className="velora-splash-glyph"
            style={{ '--gi': i } as React.CSSProperties}
          >
            {g}
          </span>
        ))}
      </div>

      {/* Main Founder & Brand Signature Stage */}
      <div className="velora-splash-stage" onClick={(e) => e.stopPropagation()}>
        <div className="velora-splash-left">
          <div className="velora-emblem-orbit">
            <span className="orbit-ring outer" />
            <span className="orbit-ring inner" />
            <img
              src="/brand/velora-icon.png"
              alt="Velora Icon"
              className="velora-splash-icon"
            />
          </div>

          <div className="velora-splash-wordmark">
            <span className="velora-kicker">
              <Sparkles size={11} />
              <span>FOUNDER EDITION</span>
            </span>
            <h1 className="velora-splash-title">VELORA</h1>
            <p className="velora-splash-tagline">Run any language. Anywhere.</p>
          </div>
        </div>

        <div className="velora-splash-divider" aria-hidden="true" />

        {/* Unique 3D Holographic Founder Crest */}
        <div className="velora-founder-card">
          <div className="velora-founder-ring">
            <span className="founder-arc cyan" />
            <span className="founder-arc gold" />
            <div className="velora-founder-avatar-wrap">
              <img
                src="/brand/velora-founder.png"
                alt="Founder of Velora"
                className="velora-founder-img"
              />
            </div>
          </div>

          <div className="velora-founder-meta">
            <span className="founder-role-pill">
              <Zap size={10} />
              <span>FOUNDER OF VELORA</span>
            </span>
            <div className="founder-signature-line">
              Crafted with passion for builders &amp; coders
            </div>
            <SocialLinksBar variant="splash" />
          </div>
        </div>
      </div>

      {/* Live Boot Terminal Bar */}
      <div className="velora-splash-bootbar" onClick={(e) => e.stopPropagation()}>
        <div className="bootbar-status">
          <Terminal size={12} />
          <span>{BOOT_STEPS[stepIdx]}</span>
        </div>
        <div className="bootbar-track">
          <div className="bootbar-fill" />
        </div>
        <button className="velora-skip-btn" onClick={handleSkip}>
          Enter Studio →
        </button>
      </div>
    </div>
  );
};
