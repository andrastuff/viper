'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import {
  type ClarificationOptions as ClarificationOptionsData,
  isClarificationExpired,
} from '@/lib/clarification';

interface ClarificationOptionsProps {
  data: ClarificationOptionsData;
  /** Mengirim value option/cancel sebagai pesan user biasa (mis. "1", "batal"); offerId
   *  ikut dikirim agar backend hanya me-resolve ke offer yang ditampilkan (anti stale). */
  onSend: (value: string, opts?: { offerId?: string }) => void;
  /** True bila bubble ini bukan pesan terakhir → offer sudah berganti, nonaktifkan tombol. */
  stale?: boolean;
}

/**
 * Phase 6 - UI Renderer.
 * Render chips/buttons di bawah bubble AI untuk active offer `select`.
 * - Klik option → onSend(option.value) (membuat user message biasa).
 * - Cancel → onSend(cancel.value || 'batal').
 * - Semua nonaktif bila sudah melewati expiresAt.
 * - TIDAK pernah dirender untuk boolean offer (offer itu tetap footer text).
 */
export function ClarificationOptions({ data, onSend, stale }: ClarificationOptionsProps) {
  // Re-render saat expiry tercapai supaya tombol langsung nonaktif tanpa perlu interaksi.
  const [now, setNow] = useState(() => Date.now());
  // Nonaktif bila kedaluwarsa (waktu) ATAU stale (offer sudah berganti ke turn lebih baru).
  const disabled = isClarificationExpired(data, now) || !!stale;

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

  const handleSelect = (value: string) => {
    if (disabled) return;
    onSend(value, { offerId: data.offerId });
  };

  const cancelLabel = data.cancel?.label || 'Batalkan';
  const cancelValue = data.cancel?.value || 'batal';

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      className="mt-2 flex flex-wrap gap-2"
      role="group"
      aria-label="Pilihan tindakan"
    >
      {data.prompt && (
        <p className="w-full text-sm leading-6 text-zinc-600">
          {data.prompt}
        </p>
      )}

      {data.options.map((option) => (
        <button
          key={`${option.index}-${option.value}`}
          type="button"
          disabled={disabled}
          onClick={() => handleSelect(option.value)}
          className={cn(
            'rounded-full border px-3 py-1.5 text-sm leading-5 shadow-sm transition',
            disabled
              ? 'cursor-not-allowed border-zinc-200 bg-zinc-50 text-zinc-400'
              : 'border-zinc-300 bg-white text-zinc-800 hover:border-zinc-900 hover:bg-zinc-900 hover:text-white'
          )}
        >
          <span className="mr-1 font-semibold tabular-nums">{option.index}.</span>
          {option.label}
        </button>
      ))}

      <button
        type="button"
        disabled={disabled}
        onClick={() => handleSelect(cancelValue)}
        className={cn(
          'rounded-full border px-3 py-1.5 text-sm leading-5 shadow-sm transition',
          disabled
            ? 'cursor-not-allowed border-zinc-200 bg-zinc-50 text-zinc-400'
            : 'border-zinc-200 bg-zinc-50 text-zinc-500 hover:border-red-300 hover:bg-red-50 hover:text-red-600'
        )}
      >
        {cancelLabel}
      </button>

      {disabled && (
        <span className="w-full pt-0.5 text-xs text-zinc-400">
          {stale
            ? 'Pilihan ini sudah tidak aktif — kirim pertanyaannya lagi untuk memilih.'
            : 'Pilihan ini sudah kedaluwarsa.'}
        </span>
      )}
    </motion.div>
  );
}
