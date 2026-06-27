'use client';

import { Bot, Radio, Workflow, Brain } from 'lucide-react';
import { usePipelineSettingsStore } from '@/store/usePipelineSettingsStore';

interface RightSidebarProps {
  suggestedPrompts: string[];
  onPromptClick: (prompt: string) => void;
}

/** Switch on/off kecil untuk toggle fitur pipeline. */
function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onClick}
      className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
        on ? 'bg-emerald-500' : 'bg-zinc-300'
      }`}
    >
      <span
        className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${
          on ? 'translate-x-3.5' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

export function RightSidebar({ suggestedPrompts, onPromptClick }: RightSidebarProps) {
  return (
    <aside className="hidden w-[320px] shrink-0 border-l border-zinc-200/80 bg-[#fbfbfa] xl:flex xl:flex-col">
      <div className="border-b border-zinc-200/80 p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold">Runtime</div>
            <div className="text-xs text-zinc-500">WebSocket primary</div>
          </div>
        </div>
      </div>

      <div className="space-y-4 p-5">
        <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Radio className="h-4 w-4 text-emerald-600" />
            Live connection
          </div>
          <p className="mt-2 text-xs leading-5 text-zinc-500">
            Chat uses WebSocket first and falls back to HTTP when the socket is unavailable.
          </p>
        </div>

        <PipelineSurfacePanel />

        <div>
          <div className="mb-2 text-xs font-medium uppercase tracking-wide text-zinc-400">Try next</div>
          <div className="space-y-2">
            {suggestedPrompts.map((prompt) => (
              <button
                key={prompt}
                onClick={() => onPromptClick(prompt)}
                className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-left text-xs text-zinc-600 shadow-sm transition-colors hover:border-zinc-300 hover:bg-zinc-50"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}

/** Panel "Pipeline surface" — toggle fitur pipeline. Reasoning aktif; Memory/Automation/Recovery
 *  masih statis (placeholder untuk toggle berikutnya). */
function PipelineSurfacePanel() {
  const reasoning = usePipelineSettingsStore((s) => s.reasoning);
  const setReasoning = usePipelineSettingsStore((s) => s.setReasoning);

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Workflow className="h-4 w-4 text-zinc-700" />
        Pipeline surface
      </div>
      <div className="mt-3 space-y-2.5 text-xs text-zinc-500">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <Brain className="h-3.5 w-3.5 text-emerald-600" />
            Reasoning
          </span>
          <Toggle on={reasoning} onClick={() => setReasoning(!reasoning)} />
        </div>
        <div className="flex justify-between"><span>Memory</span><span>Enabled</span></div>
        <div className="flex justify-between"><span>Automation</span><span>Enabled</span></div>
        <div className="flex justify-between"><span>Recovery</span><span>Enabled</span></div>
      </div>
    </div>
  );
}