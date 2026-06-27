'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Loader2, Paperclip, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface MessageInputProps {
  onSend: (text: string) => void;
  isLoading: boolean;
  isDisabled?: boolean;
}

export function MessageInput({ onSend, isLoading, isDisabled }: MessageInputProps) {
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = '0px';
    input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
  }, [text]);

  // Auto-focus setelah loading selesai
  useEffect(() => {
    if (!isLoading && !isDisabled) {
      inputRef.current?.focus();
    }
  }, [isLoading, isDisabled]);

  const handleSubmit = (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!text.trim() || isLoading || isDisabled) return;
    onSend(text.trim());
    setText('');
    // Fokus balik setelah clear
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div className="shrink-0 border-t border-zinc-200/80 bg-white px-4 py-4 lg:px-6">
      <form onSubmit={handleSubmit} className="mx-auto max-w-3xl">
        <div className="rounded-2xl border border-zinc-200 bg-white p-2 shadow-[0_10px_40px_rgba(15,23,42,0.08)]">
          <textarea
            ref={inputRef}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Kirim pesan ke VIPER..."
            disabled={isLoading || isDisabled}
            rows={1}
            className="max-h-[180px] min-h-12 w-full resize-none bg-transparent px-3 py-3 text-sm leading-6 text-zinc-950 outline-none placeholder:text-zinc-400 disabled:cursor-not-allowed disabled:opacity-60"
          />

          <div className="flex items-center justify-between gap-2 px-1 pb-1">
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8 rounded-lg text-zinc-500 hover:text-zinc-900">
                <Paperclip className="h-4 w-4" />
              </Button>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8 rounded-lg text-zinc-500 hover:text-zinc-900">
                <SlidersHorizontal className="h-4 w-4" />
              </Button>
              <span className="hidden text-xs text-zinc-400 sm:inline">Enter untuk kirim, Shift+Enter untuk baris baru</span>
            </div>

            <Button
              type="submit"
              size="icon"
              disabled={isLoading || isDisabled || !text.trim()}
              className={cn(
                'h-9 w-9 rounded-xl bg-zinc-950 text-white hover:bg-zinc-800',
                !text.trim() && 'bg-zinc-200 text-zinc-400 hover:bg-zinc-200'
              )}
            >
              {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
