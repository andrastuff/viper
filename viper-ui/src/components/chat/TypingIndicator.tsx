'use client';

import { motion } from 'framer-motion';
import { Loader2 } from 'lucide-react';

export function TypingIndicator() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      className="flex items-center gap-2 px-4 py-2 text-sm text-muted-foreground"
    >
      <Loader2 className="w-4 h-4 animate-spin" />
      <span>VIPER sedang berpikir...</span>
    </motion.div>
  );
}