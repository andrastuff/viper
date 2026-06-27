'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import {
  type ConfirmationFooter as ConfirmationFooterData,
  isConfirmationFooterExpired,
} from '@/lib/confirmation-footer';

interface ConfirmationFooterProps {
  data: ConfirmationFooterData;
  onSend: (value: string) => void;
  stale?: boolean;
}

export function ConfirmationFooter({ data, onSend, stale }: ConfirmationFooterProps) {
  const [now, setNow] = useState(() => Date.now());
  const disabled = isConfirmationFooterExpired(data, now) || !!stale;

  useEffect(() => {
    if (data.expiresAt <= 0) return;
    const remaining = data.expiresAt - Date.now();
    if (remaining <= 0) {
      setNow(Date.now());
      return;
    }
    const timer = setTimeout(() => setNow(Date.now()), remaining + 50);
    return () => clearTimeout(timer);
  }, [data.expiresAt]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      className="mt-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-700"
      role="group"
      aria-label="Konfirmasi tindakan"
    >
      {data.note && (
        <p className="mb-2 leading-6 text-zinc-600">{data.note}</p>
      )}

      <p className="mb-2 font-medium text-zinc-800">{data.prompt}</p>

      <div className="flex flex-wrap gap-2">
        {data.actions.map((action) => (
          <button
            key={`${action.kind}-${action.value}`}
            type="button"
            disabled={disabled}
            onClick={() => {
              if (!disabled) onSend(action.value);
            }}
            className={cn(
              'rounded-full border px-3 py-1.5 text-sm leading-5 shadow-sm transition',
              disabled && 'cursor-not-allowed border-zinc-200 bg-zinc-100 text-zinc-400',
              !disabled && action.kind === 'confirm' && 'border-zinc-900 bg-zinc-900 text-white hover:bg-zinc-700',
              !disabled && action.kind === 'edit' && 'border-zinc-300 bg-white text-zinc-800 hover:border-zinc-900',
              !disabled && action.kind === 'cancel' && 'border-zinc-200 bg-white text-zinc-500 hover:border-red-300 hover:bg-red-50 hover:text-red-600'
            )}
          >
            {action.label}
          </button>
        ))}
      </div>

      {disabled && (
        <span className="mt-2 block text-xs text-zinc-400">
          {stale
            ? 'Konfirmasi ini sudah tidak aktif.'
            : 'Konfirmasi ini sudah kedaluwarsa.'}
        </span>
      )}
    </motion.div>
  );
}
