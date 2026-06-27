'use client';

import { useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { MessageBubble } from './MessageBubble';
import { TypingIndicator } from './TypingIndicator';
import { useChatStore } from '@/store/useChatStore';
import { Brain, Sparkles } from 'lucide-react';

interface ChatWindowProps {
  suggestedPrompts?: string[];
  onPromptClick?: (prompt: string) => void;
  /** Mengirim pesan dari dalam bubble (mis. klik clarification option). */
  onSend?: (value: string, opts?: { offerId?: string }) => void;
}

export function ChatWindow({ suggestedPrompts = [], onPromptClick, onSend }: ChatWindowProps) {
  const messages = useChatStore((s) => s.messages);
  const isLoading = useChatStore((s) => s.isLoading);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [messages, isLoading]);

  return (
    <div
      ref={scrollRef}
      className="flex-1 overflow-y-auto"
    >
      {messages.length === 0 && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="mx-auto flex min-h-full w-full max-w-3xl flex-col items-center justify-center px-6 py-12 text-center"
        >
          <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-950 text-white shadow-lg">
            <Brain className="h-7 w-7" />
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs text-zinc-500 shadow-sm">
            <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
            VIPER cognitive assistant
          </div>
          <h2 className="mt-4 text-2xl font-semibold tracking-tight text-zinc-950">
            Apa yang ingin Anda kerjakan?
          </h2>
          <p className="mt-3 max-w-xl text-sm leading-6 text-zinc-500">
            Tanyakan data operasional, minta ringkasan memory, buat reminder, atau lanjutkan pekerjaan dari percakapan sebelumnya.
          </p>
          {suggestedPrompts.length > 0 && (
            <div className="mt-8 grid w-full max-w-2xl gap-2 sm:grid-cols-3">
              {suggestedPrompts.map((prompt) => (
                <button
                  key={prompt}
                  onClick={() => onPromptClick?.(prompt)}
                  className="min-h-20 rounded-xl border border-zinc-200 bg-white p-4 text-left text-sm leading-5 text-zinc-700 shadow-sm transition hover:border-zinc-300 hover:bg-zinc-50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          )}
        </motion.div>
      )}

      {messages.length > 0 && (
        <div className="mx-auto w-full max-w-4xl px-4 py-6 lg:px-6">
          <AnimatePresence initial={false}>
            {messages.map((msg, i) => (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
              >
                {/* Active offer itu tunggal & mengikuti turn terakhir. Tombol clarification
                    hanya aktif di pesan PALING AKHIR — bubble lama jadi stale (cegah klik
                    tombol usang yang akan ter-resolve ke offer yang sudah berganti). */}
                <MessageBubble message={msg} onSend={onSend} clarificationStale={i !== messages.length - 1} />
              </motion.div>
            ))}
          </AnimatePresence>

          {isLoading && <TypingIndicator />}
        </div>
      )}
    </div>
  );
}
