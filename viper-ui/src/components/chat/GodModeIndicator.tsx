'use client';

import { useGodModeStore } from '@/store/useGodModeStore';
import { Shield, X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useEffect } from 'react';

export function GodModeIndicator() {
  const active = useGodModeStore((s) => s.active);
  const expiresAt = useGodModeStore((s) => s.expiresAt);
  const exit = useGodModeStore((s) => s.exit);

  const label = formatModeLabel(active);

  useEffect(() => {
    if (!active || !expiresAt) return;
    const delay = Math.max(0, expiresAt - Date.now());
    const timer = window.setTimeout(() => {
      useGodModeStore.getState().exit();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [active, expiresAt]);

  return (
    <AnimatePresence>
      {active && (
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -20 }}
          className="flex items-center justify-between bg-amber-50 border-b border-amber-200 px-4 py-2"
        >
          <div className="flex items-center gap-2 text-amber-800 text-xs font-medium">
            <Shield className="w-3.5 h-3.5" />
            <span>GOD MODE: {label}</span>
            <span className="text-amber-500">— ketik &quot;exit&quot; untuk keluar</span>
          </div>
          <button
            onClick={exit}
            className="text-amber-500 hover:text-amber-800 transition-colors"
            title="Exit mode"
          >
            <X className="w-4 h-4" />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function formatModeLabel(mode: string | null) {
  if (!mode) return '';
  return mode
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
