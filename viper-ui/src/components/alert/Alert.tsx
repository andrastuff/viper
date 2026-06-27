// components/static/Alert.tsx
import React from "react";
import { 
  Info, 
  AlertTriangle, 
  XCircle, 
  X,
  CheckCircle,
} from "lucide-react";

export type AlertType = "info" | "warning" | "danger" | "success";

interface AlertProps {
  type: AlertType;
  title: string;
  message: string;
  onClose?: () => void;
  showCloseButton?: boolean;
  className?: string;
}

const Alert: React.FC<AlertProps> = ({
  type,
  title,
  message,
  onClose,
  showCloseButton = true,
  className = "",
}) => {
  const alertConfig = {
    info: {
      icon: <Info size={18} strokeWidth={2.5} />,
      bgColor: "bg-blue-50/50",
      borderColor: "border-blue-100",
      accentColor: "bg-blue-600",
      iconColor: "text-blue-600",
      titleColor: "text-blue-900",
      textColor: "text-blue-700/80",
      shadow: "shadow-blue-900/5",
    },
    warning: {
      icon: <AlertTriangle size={18} strokeWidth={2.5} />,
      bgColor: "bg-amber-50/50",
      borderColor: "border-amber-100",
      accentColor: "bg-amber-500",
      iconColor: "text-amber-600",
      titleColor: "text-amber-900",
      textColor: "text-amber-800/80",
      shadow: "shadow-amber-900/5",
    },
    danger: {
      icon: <XCircle size={18} strokeWidth={2.5} />,
      bgColor: "bg-red-50/50",
      borderColor: "border-red-100",
      accentColor: "bg-red-600",
      iconColor: "text-red-600",
      titleColor: "text-red-900",
      textColor: "text-red-700/80",
      shadow: "shadow-red-900/5",
    },
    success: {
      icon: <CheckCircle size={18} strokeWidth={2.5} />,
      bgColor: "bg-emerald-50/50",
      borderColor: "border-emerald-100",
      accentColor: "bg-emerald-600",
      iconColor: "text-emerald-600",
      titleColor: "text-emerald-900",
      textColor: "text-emerald-800/80",
      shadow: "shadow-emerald-900/5",
    },
  };

  const config = alertConfig[type];

  return (
    <div
      className={`relative group overflow-hidden rounded-xl border ${config.borderColor} ${config.bgColor} ${config.shadow} shadow-lg backdrop-blur-sm p-4 transition-all duration-300 animate-in fade-in slide-in-from-right-4 ${className}`}
      role="alert"
    >
      {/* Accent bar (Modern touch) */}
      <div className={`absolute left-0 top-0 bottom-0 w-1 ${config.accentColor}`} />

      <div className="flex gap-3">
        <div className={`flex-shrink-0 ${config.iconColor} p-0.5`}>
          {config.icon}
        </div>
        
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between">
            <h3 className={`text-sm font-bold leading-none ${config.titleColor}`}>
              {title}
            </h3>
            
            {showCloseButton && onClose && (
              <button
                type="button"
                onClick={onClose}
                className={`
                  inline-flex items-center justify-center cursor-pointer
                  h-7 w-7 rounded-lg
                  ${config.iconColor}
                  opacity-70 hover:opacity-100
                  hover:bg-black/5
                  transition-all duration-200
                  focus:outline-none focus:ring-2 focus:ring-black/10
                `}
                aria-label="Close"
              >
                <X size={14} strokeWidth={2.5} />
              </button>
            )}
          </div>
          
          <div className={`mt-1.5 text-xs sm:text-sm font-medium leading-relaxed ${config.textColor}`}>
            {message}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Alert;