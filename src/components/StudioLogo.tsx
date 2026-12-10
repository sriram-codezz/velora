import React from 'react';

interface StudioLogoProps {
  size?: number;
  variant?: 'circle' | 'app-icon';
  className?: string;
}

export const StudioLogo: React.FC<StudioLogoProps> = ({
  size = 30,
  variant = 'circle',
  className = '',
}) => {
  const gradId = React.useId();

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      aria-label="nexcode Logo"
    >
      <defs>
        <linearGradient id={gradId} x1="10" y1="10" x2="54" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ff6296" />
          <stop offset="52%" stopColor="#ff7a6b" />
          <stop offset="100%" stopColor="#ffa947" />
        </linearGradient>
      </defs>

      {variant === 'app-icon' ? (
        <>
          <rect x="2" y="2" width="60" height="60" rx="16" fill="#0b0e17" />
          <circle cx="32" cy="32" r="21" fill={`url(#${gradId})`} />
          <path
            d="M23 24.2L30.5 32L23 39.8"
            stroke="#0b0e17"
            strokeWidth="4.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M34 24.2L41.5 32L34 39.8"
            stroke="#0b0e17"
            strokeWidth="4.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <>
          <circle cx="32" cy="32" r="30" fill={`url(#${gradId})`} />
          <path
            d="M19.5 21L30 32L19.5 43"
            stroke="#0b0e17"
            strokeWidth="6.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M34.5 21L45 32L34.5 43"
            stroke="#0b0e17"
            strokeWidth="6.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
};
