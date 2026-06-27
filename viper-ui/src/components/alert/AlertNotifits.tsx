"use client";

import Link from "next/link";
import { useState, useEffect } from "react";
import {
  X,
  Info,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

type AlertType = "info" | "success" | "warning" | "danger";

interface AlertNotifitsProps {
  message: string;
  href?: string;
  onClick?: () => void;
  type?: AlertType;
  autoClose?: boolean;
  duration?: number; // in ms
}

export default function AlertNotifits({
  message,
  href,
  onClick,
  type = "info",
  autoClose = false,
  duration = 5000,
}: AlertNotifitsProps) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (!autoClose) return;

    const timer = setTimeout(() => {
      setVisible(false);
    }, duration);

    return () => clearTimeout(timer);
  }, [autoClose, duration]);

  const styles = {
    info: {
      icon: Info,
      accent: "from-blue-500 to-blue-400",
      text: "text-blue-700",
      iconColor: "text-blue-600",
    },
    success: {
      icon: CheckCircle2,
      accent: "from-emerald-500 to-emerald-400",
      text: "text-emerald-700",
      iconColor: "text-emerald-600",
    },
    warning: {
      icon: AlertTriangle,
      accent: "from-amber-500 to-amber-400",
      text: "text-amber-700",
      iconColor: "text-amber-600",
    },
    danger: {
      icon: AlertCircle,
      accent: "from-rose-500 to-rose-400",
      text: "text-rose-700",
      iconColor: "text-rose-600",
    },
  };

  const config = styles[type];
  const Icon = config.icon;

  const handleClick = () => {
    if (onClick) onClick();
  };

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
            initial={{ opacity: 0, y: -40, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{
                type: "spring",
                stiffness: 260,
                damping: 18,
                mass: 0.8,
                delay: 0.3,
            }}
            className="relative w-full overflow-hidden rounded-xl 
                        bg-white/70 backdrop-blur-xl border border-white/40
                        shadow-lg shadow-black/5"
            >

          {/* Gradient Accent Line */}
          <div
            className={`absolute left-0 top-0 bottom-0 w-1.5 bg-gradient-to-b ${config.accent}`}
          />

          {/* Soft Glow Background */}
          <div
            className={`absolute inset-0 bg-gradient-to-r ${config.accent} opacity-5`}
          />

          <div className="relative flex items-start md:items-center justify-between px-4 py-3 gap-2">
            {/* Left Section */}
            <div className="flex items-start md:items-center gap-4">
              <div className="p-2 rounded-xl bg-white/60 backdrop-blur-md shadow-sm">
                <Icon size={20} className={config.iconColor} />
              </div>

              <div className={`text-sm font-medium leading-relaxed ${config.text}`}>
                {href ? (
                  <Link
                    href={href}
                    onClick={handleClick} // ✅ support both
                    className="group inline-flex items-center gap-1 underline-offset-4 hover:underline"
                  >
                    {message}
                    <span className="transition-transform duration-200 group-hover:translate-x-1">
                      →
                    </span>
                  </Link>
                ) : onClick ? (
                  <button
                    onClick={handleClick}
                    className="group inline-flex items-center gap-1 underline-offset-4 hover:underline cursor-pointer"
                  >
                    {message}
                    <span className="transition-transform duration-200 group-hover:translate-x-1">
                      →
                    </span>
                  </button>
                ) : (
                  message
                )}
              </div>
            </div>

            {/* Close Button */}
            <button
              onClick={() => setVisible(false)}
              className="p-2 rounded-full hover:bg-black/5 transition-colors"
              aria-label="Close alert"
            >
              <X size={18} className="text-gray-500" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
