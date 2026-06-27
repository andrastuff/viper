'use client';

import { useConnection } from '@/hooks/useConnection';
import { Wifi, WifiOff, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'framer-motion';

export function ConnectionStatus() {
  const { status, isConnected, isDisconnected, isConnecting, connect } = useConnection();

  return (
    <div className="flex items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs shadow-sm">
      <AnimatePresence mode="wait">
        <motion.div
          key={status}
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.8, opacity: 0 }}
          transition={{ duration: 0.15 }}
          className={cn(
            'w-2 h-2 rounded-full',
            isConnected && 'bg-green-500',
            isConnecting && 'bg-yellow-500 animate-pulse',
            isDisconnected && 'bg-red-500'
          )}
        />
      </AnimatePresence>

      <span className="hidden text-zinc-600 sm:inline">
        {isConnected && 'Terhubung'}
        {isConnecting && 'Menghubungkan...'}
        {isDisconnected && 'Terputus'}
      </span>

      {isConnected && <Wifi className="w-3 h-3 text-green-500 hidden sm:block" />}
      {isConnecting && <RefreshCw className="w-3 h-3 text-yellow-500 animate-spin" />}
      {isDisconnected && <WifiOff className="w-3 h-3 text-red-500" />}

      {isDisconnected && (
        <button
          onClick={connect}
          className="flex items-center gap-1 text-[10px] text-emerald-700 hover:underline"
        >
          <RefreshCw className="w-3 h-3" />
          <span className="hidden sm:inline">Sambungkan ulang</span>
        </button>
      )}
    </div>
  );
}
