import React from 'react';

interface BadgeProps {
  variant?: 'default' | 'success' | 'warning' | 'error' | 'info';
  children: React.ReactNode;
  className?: string;
}

const variantStyles: Record<string, string> = {
  default: 'bg-msi-muted/20 text-msi-muted',
  success: 'bg-msi-green/15 text-msi-green',
  warning: 'bg-msi-amber/15 text-msi-amber',
  error:   'bg-msi-red/15 text-msi-red',
  info:    'bg-msi-accent/15 text-msi-accent',
};

const Badge: React.FC<BadgeProps> = ({ variant = 'default', children, className = '' }) => {
  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 py-px rounded-sm text-[9px] font-bold tracking-widest uppercase ${variantStyles[variant]} ${className}`}
    >
      {children}
    </span>
  );
};

export default Badge;
