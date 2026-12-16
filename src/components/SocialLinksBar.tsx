import React from 'react';
import { Globe } from 'lucide-react';
import { isTauriRuntime } from '../storage/workspaceFs';

export interface CreatorLink {
  id: 'github' | 'linkedin' | 'web';
  label: string;
  title: string;
  href: string;
}

export const CREATOR_LINKS: CreatorLink[] = [
  {
    id: 'github',
    label: 'GitHub',
    title: 'GitHub — sriram-codezz',
    href: 'https://github.com/sriram-codezz',
  },
  {
    id: 'linkedin',
    label: 'LinkedIn',
    title: 'LinkedIn — Sriram Kumar',
    href: 'https://www.linkedin.com/in/sriram-kumar-1178a7454',
  },
  {
    id: 'web',
    label: 'Web',
    title: 'Portfolio — shree-codezz.vercel.app',
    href: 'https://shree-codezz.vercel.app/',
  },
];

function renderBrandIcon(id: CreatorLink['id'], size: number) {
  if (id === 'github') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 0.5C5.65 0.5 0.5 5.65 0.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.69-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.19-3.08-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a10.98 10.98 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.08 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.06.78 2.14 0 1.55-.01 2.79-.01 3.17 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35 0.5 12 0.5Z" />
      </svg>
    );
  }
  if (id === 'linkedin') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M19 3A2 2 0 0 1 21 5V19A2 2 0 0 1 19 21H5A2 2 0 0 1 3 19V5A2 2 0 0 1 5 3H19M18.5 18.5V13.2A3.26 3.26 0 0 0 15.24 9.94C14.39 9.94 13.4 10.46 12.92 11.24V10.13H10.13V18.5H12.92V13.57C12.92 12.8 13.54 12.17 14.31 12.17A1.4 1.4 0 0 1 15.71 13.57V18.5H18.5M6.88 8.56A1.68 1.68 0 0 0 8.56 6.88C8.56 5.95 7.81 5.19 6.88 5.19A1.69 1.69 0 0 0 5.19 6.88C5.19 7.81 5.95 8.56 6.88 8.56M8.27 18.5V10.13H5.5V18.5H8.27Z" />
      </svg>
    );
  }
  return <Globe size={size} aria-hidden="true" />;
}

interface SocialLinksBarProps {
  variant: 'topbar' | 'sidebar' | 'splash';
}

export const SocialLinksBar: React.FC<SocialLinksBarProps> = ({ variant }) => {
  const iconSize = variant === 'topbar' ? 14 : 13;

  const handleLinkClick = async (
    e: React.MouseEvent<HTMLAnchorElement>,
    href: string
  ) => {
    e.stopPropagation();
    if (isTauriRuntime()) {
      e.preventDefault();
      try {
        const { openUrl } = await import('@tauri-apps/plugin-opener');
        await openUrl(href);
      } catch {
        window.open(href, '_blank', 'noopener,noreferrer');
      }
    }
  };

  return (
    <div className={`creator-links-bar variant-${variant}`} role="navigation" aria-label="Creator links">
      {CREATOR_LINKS.map((link) => (
        <a
          key={link.id}
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          className={`creator-link-btn is-${link.id}`}
          title={link.title}
          aria-label={link.title}
          onClick={(e) => void handleLinkClick(e, link.href)}
        >
          {renderBrandIcon(link.id, iconSize)}
          {variant !== 'topbar' && <span>{link.label}</span>}
        </a>
      ))}
    </div>
  );
};
