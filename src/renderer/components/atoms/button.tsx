import React from 'react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
}

const variantStyles: Record<string, string> = {
  primary:   'bg-msi-accent text-white hover:bg-msi-accent/85 border border-msi-accent',
  secondary: 'bg-msi-card border border-msi-border text-msi-text hover:bg-msi-line',
  ghost:     'text-msi-muted hover:text-msi-text hover:bg-msi-card border border-transparent',
  danger:    'bg-msi-red/10 text-msi-red border border-msi-red/30 hover:bg-msi-red/20',
};

const sizeStyles: Record<string, string> = {
  sm: 'px-2.5 py-1 text-[11px]',
  md: 'px-3 py-1.5 text-xs',
  lg: 'px-4 py-2 text-xs',
};

const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  size = 'md',
  className = '',
  disabled,
  children,
  ...props
}) => {
  return (
    <button
      className={`
        inline-flex items-center justify-center gap-1.5 rounded-sm font-semibold tracking-wide
        transition-colors duration-150 focus:outline-none
        disabled:opacity-35 disabled:cursor-not-allowed
        ${variantStyles[variant]} ${sizeStyles[size]} ${className}
      `}
      disabled={disabled}
      {...props}
    >
      {children}
    </button>
  );
};

export default Button;
