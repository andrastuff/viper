'use client';

import { motion } from 'framer-motion';
import type { SlotFillingFooter as SlotFillingFooterData } from '@/lib/slot-filling-footer';

interface SlotFillingFooterProps {
  data: SlotFillingFooterData;
}

export function SlotFillingFooter({ data }: SlotFillingFooterProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      className="mt-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-700"
    >
      <p className="font-medium leading-6">{data.prompt}</p>

      {data.examples && data.examples.length > 0 && (
        <div className="mt-2">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-400">Contoh</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 leading-6">
            {data.examples.map((example, index) => (
              <li key={`${index}-${example}`}>{example}</li>
            ))}
          </ul>
        </div>
      )}
    </motion.div>
  );
}

