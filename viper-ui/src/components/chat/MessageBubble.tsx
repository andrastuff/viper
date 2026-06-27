'use client';

import { useState, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { motion } from 'framer-motion';
import { Bot, Check, Copy, User, Brain, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { messageHandler } from '@/lib/message-handler';
import { ClarificationOptions } from './ClarificationOptions';
import { getClarificationOptions } from '@/lib/clarification';
import { ConfirmationFooter } from './ConfirmationFooter';
import { getConfirmationFooter } from '@/lib/confirmation-footer';
import { ActionFooter } from './ActionFooter';
import { getActionFooter } from '@/lib/action-footer';
import { SlotFillingFooter } from './SlotFillingFooter';
import { getSlotFillingFooter } from '@/lib/slot-filling-footer';

type TaskStatus = {
  key?: string;
  resource?: string;
  status?: string;
};

interface MessageBubbleProps {
  message: {
    id: string;
    type: 'user' | 'ai' | 'system' | 'error';
    text: string;
    timestamp: number;
    status: string;
    metadata?: Record<string, unknown>;
  };
  /** Mengirim pesan (mis. value option clarification). Diteruskan dari ChatLayout.
   *  opts.offerId menyertai pilihan agar backend memvalidasi offer yang benar. */
  onSend?: (value: string, opts?: { offerId?: string }) => void;
  /** True bila bubble ini BUKAN pesan terakhir → tombol clarification dinonaktifkan (stale). */
  clarificationStale?: boolean;
}

/** Reveal teks progresif (typewriter) agar thinking "mengalir" saat streaming. Saat selesai
 *  (enabled=false) langsung tampilkan penuh. Lanjut dari posisi terakhir saat teks bertambah. */
function useTypewriter(fullText: string, enabled: boolean): string {
  const [shown, setShown] = useState(enabled ? '' : fullText);
  const idxRef = useRef(enabled ? 0 : fullText.length);

  useEffect(() => {
    if (!enabled) {
      idxRef.current = fullText.length;
      setShown(fullText);
      return;
    }
    if (idxRef.current > fullText.length) idxRef.current = 0; // teks berganti/menyusut → ulang
    const id = setInterval(() => {
      idxRef.current = Math.min(idxRef.current + 2, fullText.length);
      setShown(fullText.slice(0, idxRef.current));
      if (idxRef.current >= fullText.length) clearInterval(id);
    }, 18);
    return () => clearInterval(id);
  }, [fullText, enabled]);

  return enabled ? shown : fullText;
}

function getPartialStatus(metadata?: Record<string, unknown>) {
  const partialSuccess = metadata?.partialSuccess as { completedCount?: number; pendingCount?: number } | undefined;
  if (!partialSuccess) return null;

  const completedTasks = Array.isArray(metadata?.completedTasks)
    ? (metadata.completedTasks as TaskStatus[])
    : [];
  const pendingTasks = Array.isArray(metadata?.pendingTasks)
    ? (metadata.pendingTasks as TaskStatus[])
    : [];

  const completedCount = partialSuccess.completedCount ?? completedTasks.length;
  const pendingCount = partialSuccess.pendingCount ?? pendingTasks.length;
  const pendingLabels = pendingTasks
    .map((task) => task.key || task.resource)
    .filter(Boolean)
    .slice(0, 2)
    .join(', ');

  return { completedCount, pendingCount, pendingLabels };
}

export function MessageBubble({ message, onSend, clarificationStale }: MessageBubbleProps) {
  const [copied, setCopied] = useState(false);
  const [thinkingOpen, setThinkingOpen] = useState(false);

  const isUser = message.type === 'user';
  const isSystem = message.type === 'system';
  const isError = message.type === 'error';
  const clarification = getClarificationOptions(message.metadata);
  const confirmationFooter = getConfirmationFooter(message.metadata);
  const actionFooter = getActionFooter(message.metadata);
  const slotFillingFooter = getSlotFillingFooter(message.metadata);
  const partialStatus = getPartialStatus(message.metadata);
  // Streaming: pending bubble (status='streaming') yang belum punya teks → tampilkan progress.
  const streamStatus =
    !isUser && message.status === 'streaming' && !message.text?.trim()
      ? ((message.metadata?.streamStatus as string) || 'Memproses…')
      : null;

  // "Thinking" trace VIPER (understanding + planner) — ditampilkan sebagai panel collapsible.
  const reasoning =
    !isUser && Array.isArray((message.metadata as any)?.reasoning)
      ? ((message.metadata as any).reasoning as Array<{ stage?: string; text: string }>)
      : [];
  const isStreaming = message.status === 'streaming';
  // Gabung jejak thinking jadi satu blok mengalir, lalu reveal progresif (typewriter) saat streaming.
  const fullThinking = reasoning.map((r) => r.text).join('\n');
  const shownThinking = useTypewriter(fullThinking, isStreaming);

  const handleCopy = async () => {
    await messageHandler.copyToClipboard(message.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (isSystem) {
    return (
      <div className="my-4 flex justify-center">
        <span className="rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs text-zinc-500">
          {message.text}
        </span>
      </div>
    );
  }

  return (
    <div className={cn('group mb-5 flex w-full gap-3', isUser ? 'justify-end' : 'justify-start')}>
      {!isUser && (
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-zinc-100 text-zinc-600">
          <Bot className="h-3.5 w-3.5" />
        </div>
      )}

      <div className={cn('min-w-0 max-w-[82%]', isUser ? 'items-end' : 'items-start')}>
        <div
          className={cn(
            'relative text-sm leading-7',
            isUser && 'rounded-2xl rounded-br-md bg-zinc-950 text-white px-4 py-3 shadow-sm',
            !isUser && !isError && 'py-1.5 text-zinc-800',
            isError && 'py-1.5 text-red-600'
          )}
        >
          {!isUser && reasoning.length > 0 && (
            <div className="mb-2">
              <button
                onClick={() => setThinkingOpen((v) => !v)}
                className="flex items-center gap-1.5 text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-600"
              >
                <Brain className="h-3.5 w-3.5" />
                <span>{isStreaming ? 'Berpikir…' : 'Thinking'}</span>
                <ChevronDown
                  className={cn('h-3.5 w-3.5 transition-transform', isStreaming || thinkingOpen ? 'rotate-180' : '')}
                />
              </button>
              {(isStreaming || thinkingOpen) && (
                <div className="mt-1.5 whitespace-pre-line border-l-2 border-zinc-200 pl-3 text-xs leading-5 text-zinc-500">
                  {shownThinking}
                  {isStreaming && shownThinking.length < fullThinking.length && (
                    <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-zinc-400 align-middle" />
                  )}
                </div>
              )}
            </div>
          )}

          {isUser ? (
            <div className="whitespace-pre-wrap break-words">{message.text}</div>
          ) : streamStatus ? (
            <div className="flex items-center gap-2 text-sm text-zinc-500">
              <span className="inline-flex gap-1" aria-hidden>
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-400 [animation-delay:-0.3s]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-400 [animation-delay:-0.15s]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-400" />
              </span>
              <span>{streamStatus}</span>
            </div>
          ) : (
            <div className="prose prose-base prose-zinc max-w-none md-content
              prose-headings:font-semibold
              prose-h1:text-lg prose-h2:text-sm prose-h3:text-sm
              prose-p:my-2 prose-p:leading-7
              prose-strong:font-semibold
              prose-code:bg-zinc-100 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded prose-code:text-sm
              prose-pre:bg-zinc-950 prose-pre:text-zinc-100 prose-pre:rounded-xl prose-pre:px-4 prose-pre:py-3
              prose-li:my-1 prose-li:marker:text-zinc-400
              prose-blockquote:border-l-2 prose-blockquote:border-zinc-300 prose-blockquote:bg-zinc-50 prose-blockquote:px-4 prose-blockquote:py-2
              prose-hr:border-zinc-200
            ">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  ol: ({ node, ...props }) => (
                    <ol className="my-2 list-decimal space-y-1 pl-6 marker:text-zinc-400" {...props} />
                  ),
                  ul: ({ node, ...props }) => (
                    <ul className="my-2 list-disc space-y-1 pl-6 marker:text-zinc-400" {...props} />
                  ),
                  li: ({ node, ...props }) => <li className="my-1 pl-1" {...props} />,
                }}
              >
                {message.text}
              </ReactMarkdown>
            </div>
          )}

          {!isError && (
            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              onClick={handleCopy}
              className="absolute -right-1 -top-1 rounded-md border border-zinc-200 bg-white p-1 text-zinc-400 opacity-0 shadow-sm transition-opacity group-hover:opacity-100"
              title="Copy message"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
            </motion.button>
          )}
        </div>

        {/* Phase 6: clarification select options — hanya untuk bubble AI yang membawa metadata. */}
        {!isUser && !isError && partialStatus && (
          <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">
            {partialStatus.completedCount > 0 && (
              <span>{partialStatus.completedCount} task selesai.</span>
            )}
            {partialStatus.pendingCount > 0 && (
              <span>
                {' '}
                {partialStatus.pendingCount} task masih menunggu detail
                {partialStatus.pendingLabels ? `: ${partialStatus.pendingLabels}` : ''}.
              </span>
            )}
          </div>
        )}

        {!isUser && !isError && clarification && onSend && (
          <ClarificationOptions data={clarification} onSend={onSend} stale={clarificationStale} />
        )}

        {!isUser && !isError && confirmationFooter && onSend && (
          <ConfirmationFooter data={confirmationFooter} onSend={onSend} stale={clarificationStale} />
        )}

        {!isUser && !isError && actionFooter && onSend && (
          <ActionFooter data={actionFooter} onSend={onSend} stale={clarificationStale} />
        )}

        {!isUser && !isError && slotFillingFooter && (
          <SlotFillingFooter data={slotFillingFooter} />
        )}

        <div className={cn('mt-1 flex items-center gap-2', isUser ? 'justify-end' : 'justify-start')}>
          <span className="text-[10px] text-zinc-400">{messageHandler.formatTimestamp(message.timestamp)}</span>
          {!isError && !isUser && typeof message.metadata?.intent === 'string' && (
            <span className="text-[10px] text-zinc-300">{message.metadata.intent}</span>
          )}
        </div>
      </div>

      {isUser && (
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-zinc-950 text-white">
          <User className="h-3.5 w-3.5" />
        </div>
      )}
    </div>
  );
}
