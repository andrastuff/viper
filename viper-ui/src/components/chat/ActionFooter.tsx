'use client';

import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import {
  type ActionFooter as ActionFooterData,
  type ActionFooterAction,
  isActionFooterActionExpired,
} from '@/lib/action-footer';

interface ActionFooterProps {
  data: ActionFooterData;
  onSend: (value: string, opts?: { offerId?: string }) => void;
  stale?: boolean;
}

export function ActionFooter({ data, onSend, stale }: ActionFooterProps) {
  const [now, setNow] = useState(() => Date.now());
  const nextExpiry = useMemo(() => {
    const expiries = data.actions
      .map(action => action.expiresAt)
      .filter((value): value is number => typeof value === 'number' && value > Date.now())
      .sort((left, right) => left - right);
    return expiries[0];
  }, [data.actions]);

  useEffect(() => {
    if (!nextExpiry) return;
    const remaining = nextExpiry - Date.now();
    if (remaining <= 0) {
      setNow(Date.now());
      return;
    }
    const timer = setTimeout(() => setNow(Date.now()), remaining + 50);
    return () => clearTimeout(timer);
  }, [nextExpiry]);

  const handleAction = (action: ActionFooterAction) => {
    if (stale || isActionFooterActionExpired(action, now)) return;

    if (action.kind === 'boolean_action') {
      onSend(action.label, action.offerId ? { offerId: action.offerId } : undefined);
      return;
    }

    onSend(action.label);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      className="mt-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2"
      role="group"
      aria-label="Tindakan lanjutan"
    >
      <p className="mb-2 text-sm leading-6 text-zinc-600">
        Saya bisa lanjutkan dengan tindakan berikut.
      </p>

      <div className="flex flex-wrap gap-2">
        {data.actions.map((action) => {
          const disabled = !!stale || isActionFooterActionExpired(action, now);
          return (
            <button
              key={action.id}
              type="button"
              disabled={disabled}
              onClick={() => handleAction(action)}
              className={cn(
                'rounded-full border px-3 py-1.5 text-sm leading-5 shadow-sm transition',
                disabled
                  ? 'cursor-not-allowed border-zinc-200 bg-zinc-100 text-zinc-400'
                  : 'border-zinc-300 bg-white text-zinc-800 hover:border-zinc-900 hover:bg-zinc-900 hover:text-white'
              )}
            >
              {action.label}
            </button>
          );
        })}
      </div>

      {stale && (
        <span className="mt-2 block text-xs text-zinc-400">
          Tindakan ini sudah tidak aktif.
        </span>
      )}
    </motion.div>
  );
}
