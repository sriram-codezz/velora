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
  return (
    <img
      src="/brand/velora-icon.png"
      alt="velora Logo"
      width={size}
      height={size}
      className={`velora-logo-img ${variant === 'circle' ? 'is-circle' : 'is-app-icon'} ${className}`.trim()}
      draggable={false}
    />
  );
};
