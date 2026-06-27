'use client';

import { Brain, ChevronDown, Settings } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConnectionStatus } from '../chat/ConnectionStatus';

interface HeaderProps {
  threadLabel?: string;
}

export function Header({ threadLabel }: HeaderProps) {
  return (
    <header className="flex h-16 shrink-0 items-center justify-between border-b border-zinc-200/80 bg-white/85 px-4 backdrop-blur-xl lg:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-950 text-white shadow-sm lg:hidden">
          <Brain className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-sm font-semibold lg:text-base">VIPER Assistant</h1>
            <ChevronDown className="h-4 w-4 text-zinc-400" />
          </div>
          <p className="truncate text-xs text-zinc-500">{threadLabel}</p>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <ConnectionStatus />
        <Button variant="outline" size="sm" className="hidden rounded-lg border-zinc-200 bg-white shadow-sm md:inline-flex">
          <Settings className="h-4 w-4" />
          Settings
        </Button>
      </div>
    </header>
  );
}