// components/ui/ToggleSwitch.tsx
import React from 'react';

interface ToggleSwitchProps {
  enabled: boolean;
  onChange: () => void;
  disabled?: boolean;
  size?: 'sm' | 'md' | 'lg';
  label?: string;
  showLabel?: boolean;
  className?: string;
}

const sizeStyles = {
  sm: {
    button: 'h-5 w-9',
    circle: 'h-3 w-3',
    circleTranslate: 'translate-x-4',
  },
  md: {
    button: 'h-6 w-11',
    circle: 'h-4 w-4',
    circleTranslate: 'translate-x-6',
  },
  lg: {
    button: 'h-7 w-14',
    circle: 'h-5 w-5',
    circleTranslate: 'translate-x-8',
  },
};

export const ToggleSwitch: React.FC<ToggleSwitchProps> = ({
  enabled,
  onChange,
  disabled = false,
  size = 'md',
  label,
  showLabel = false,
  className = '',
}) => {
  const styles = sizeStyles[size];

  return (
    <div className={`flex items-center gap-3 ${className}`}>
      <button
        type="button"
        className={`relative inline-flex ${styles.button} items-center rounded-full transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 ${
          disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
        } ${enabled ? 'bg-indigo-600' : 'bg-gray-300'}`}
        onClick={disabled ? undefined : onChange}
        disabled={disabled}
        role="switch"
        aria-checked={enabled}
      >
        <span
          className={`inline-block ${styles.circle} transform rounded-full bg-white shadow-sm transition-all duration-200 ${
            enabled ? styles.circleTranslate : 'translate-x-1'
          }`}
        />
      </button>
      {showLabel && label && (
        <span className={`text-sm ${disabled ? 'text-gray-400' : 'text-gray-700'}`}>
          {label}
        </span>
      )}
    </div>
  );
};

// Variant dengan icon (opsional)
interface ToggleSwitchWithIconProps extends ToggleSwitchProps {
  icon?: React.ReactNode;
  iconPosition?: 'left' | 'right';
  children?: React.ReactNode;
}

export const ToggleSwitchWithIcon: React.FC<ToggleSwitchWithIconProps> = ({
  icon,
  iconPosition = 'left',
  children,
  ...props
}) => {
  return (
    <div className="flex items-center gap-3">
      {icon && iconPosition === 'left' && (
        <span className="text-gray-500">{icon}</span>
      )}
      <ToggleSwitch {...props} />
      {icon && iconPosition === 'right' && (
        <span className="text-gray-500">{icon}</span>
      )}
      {children}
    </div>
  );
};

// Group toggle untuk multiple options
interface ToggleOption {
  value: string;
  label: string;
  enabled: boolean;
}

interface ToggleGroupProps {
  options: ToggleOption[];
  onChange: (value: string, enabled: boolean) => void;
  disabled?: boolean;
  size?: 'sm' | 'md' | 'lg';
  direction?: 'horizontal' | 'vertical';
}

export const ToggleGroup: React.FC<ToggleGroupProps> = ({
  options,
  onChange,
  disabled = false,
  size = 'md',
  direction = 'vertical',
}) => {
  return (
    <div className={`flex ${direction === 'vertical' ? 'flex-col space-y-3' : 'flex-row space-x-4'}`}>
      {options.map((option) => (
        <div key={option.value} className="flex items-center justify-between gap-4">
          <span className="text-sm text-gray-700">{option.label}</span>
          <ToggleSwitch
            enabled={option.enabled}
            onChange={() => onChange(option.value, !option.enabled)}
            disabled={disabled}
            size={size}
          />
        </div>
      ))}
    </div>
  );
};

export default ToggleSwitch;