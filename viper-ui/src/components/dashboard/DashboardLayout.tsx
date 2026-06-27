'use client';

import Link from 'next/link';
import {
  ArrowRight,
  Bot,
  BrainCircuit,
  Cable,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  Command,
  MessageSquareText,
  MousePointerClick,
  Play,
  Plus,
  RadioTower,
  Route,
  ShieldCheck,
  Sparkles,
  Users,
  Workflow,
  Zap,
} from 'lucide-react';
import { Sidebar } from '../layouts/Sidebar';
import { Header } from '../layouts/Header';
import { GodModeIndicator } from '../chat/GodModeIndicator';
import { Button } from '../ui/button';

const aiMetrics = [
  { label: 'AI handled conversations', value: '28,419', change: '+18.5%', icon: MessageSquareText },
  { label: 'Autonomous resolutions', value: '74.2%', change: '+9.8%', icon: CheckCircle2 },
  { label: 'Automation hours saved', value: '612h', change: '+143h', icon: Workflow },
  { label: 'Revenue influenced', value: 'Rp 184.2M', change: '+12.8%', icon: CircleDollarSign },
];

const decisionStack = [
  { step: 'Perceive', detail: 'Detects user need, emotion, topic, and intent frame', value: '0.94' },
  { step: 'Route', detail: 'Selects tool, knowledge, skill, or commercial workflow', value: '0.91' },
  { step: 'Act', detail: 'Executes grounded actions with recovery and confirmation', value: '0.88' },
  { step: 'Remember', detail: 'Keeps account context and prior interactions usable', value: '0.86' },
];

const liveSignals = [
  { label: 'Intent', value: 'Upgrade risk analysis', tone: 'text-sky-300' },
  { label: 'Context', value: 'Enterprise trial workspace', tone: 'text-emerald-300' },
  { label: 'Next action', value: 'Offer WhatsApp pilot', tone: 'text-amber-300' },
];

const agentLanes = [
  { name: 'Sales AI', volume: '1,248 leads', result: '18.4% demo conversion', icon: Users },
  { name: 'Support AI', volume: '8,912 tickets', result: '74.2% resolved', icon: ShieldCheck },
  { name: 'Ops AI', volume: '2,406 automations', result: '612h saved', icon: Workflow },
  { name: 'Channel AI', volume: '4 channels', result: 'WhatsApp pilot ready', icon: RadioTower },
];

const commercialQueue = [
  { title: 'Enterprise expansion candidate', account: 'Duluin HRIS', action: 'Prepare QBR with automation ROI' },
  { title: 'Trial needs activation', account: 'Workin Demo Co', action: 'Trigger guided onboarding chat' },
  { title: 'Channel upsell signal', account: 'Fleet Ops Group', action: 'Offer WhatsApp workflow integration' },
  { title: 'Support deflection opportunity', account: 'Finance Shared Service', action: 'Publish payroll knowledge pack' },
];

const capabilityHeatmap = [
  ['Memory', '92%'],
  ['Automation', '88%'],
  ['Knowledge', '84%'],
  ['Web crawl', '71%'],
  ['XLS', '76%'],
  ['Profile', '89%'],
  ['Trend', '81%'],
  ['Recovery', '86%'],
];

const channels = [
  { label: 'Chat', status: 'Live', detail: 'Primary AI assistant', icon: MessageSquareText },
  { label: 'WhatsApp', status: 'Pilot', detail: 'Customer activation', icon: Cable },
  { label: 'Email', status: 'Setup', detail: 'Report delivery', icon: MousePointerClick },
  { label: 'Telegram', status: 'Planned', detail: 'Internal alerts', icon: Bot },
];

function MiniWaveform() {
  const bars = [18, 34, 22, 48, 30, 60, 38, 72, 44, 56, 28, 46, 64, 36, 52, 24];

  return (
    <div className="flex h-20 items-end gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] p-3">
      {bars.map((height, index) => (
        <div
          key={`${height}-${index}`}
          className="w-full rounded-sm bg-emerald-300/80"
          style={{ height: `${height}%` }}
        />
      ))}
    </div>
  );
}

export function DashboardLayout() {
  return (
    <div className="flex h-[100dvh] overflow-hidden bg-[#f4f6f5] text-zinc-950">
      <Sidebar />

      <main className="flex min-w-0 flex-1 flex-col">
        <Header threadLabel="AI commercial cockpit" />
        <GodModeIndicator />

        <section className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-5 px-4 py-5 lg:px-6">
            <section className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
              <div className="rounded-lg border border-zinc-200 bg-white">
                <div className="grid min-h-[420px] lg:grid-cols-[minmax(0,1fr)_440px]">
                  <div className="flex flex-col justify-between p-6 lg:p-8">
                    <div>
                      <div className="inline-flex items-center gap-2 rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs font-medium text-zinc-700">
                        <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                        VIPER AI revenue engine
                      </div>
                      <h1 className="mt-5 max-w-3xl text-4xl font-semibold tracking-tight text-zinc-950 lg:text-5xl">
                        A commercial AI that listens, acts, and grows accounts.
                      </h1>
                      <p className="mt-4 max-w-2xl text-sm leading-6 text-zinc-600">
                        VIPER turns customer conversations into routed actions: sales follow-up, support answers, workflow automation, and channel delivery.
                      </p>
                    </div>

                    <div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                      {aiMetrics.map((metric) => (
                        <div key={metric.label} className="rounded-lg border border-zinc-200 bg-zinc-50 p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-950 text-white">
                              <metric.icon className="h-4 w-4" />
                            </div>
                            <span className="text-xs font-medium text-emerald-700">{metric.change}</span>
                          </div>
                          <div className="mt-4 text-2xl font-semibold text-zinc-950">{metric.value}</div>
                          <div className="mt-1 text-xs text-zinc-500">{metric.label}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="border-t border-zinc-200 bg-zinc-950 p-5 text-white lg:border-l lg:border-t-0">
                    <div className="flex h-full flex-col gap-4 rounded-lg border border-white/10 bg-white/[0.04] p-5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-emerald-300 text-zinc-950">
                            <BrainCircuit className="h-6 w-6" />
                          </div>
                          <div>
                            <div className="text-sm font-semibold">Live AI reasoning</div>
                            <div className="text-xs text-zinc-400">Commercial conversation stream</div>
                          </div>
                        </div>
                        <span className="rounded-full border border-emerald-300/30 bg-emerald-300/10 px-2.5 py-1 text-xs font-medium text-emerald-200">
                          Active
                        </span>
                      </div>

                      <div className="space-y-2 rounded-lg border border-white/10 bg-zinc-900 p-3 text-sm">
                        <div className="max-w-[88%] rounded-lg bg-white px-3 py-2 text-zinc-900">
                          Customer asks why payroll reports are late.
                        </div>
                        <div className="ml-auto max-w-[88%] rounded-lg bg-emerald-300 px-3 py-2 text-zinc-950">
                          VIPER checks knowledge, routes payroll status, offers daily report automation.
                        </div>
                        <div className="max-w-[88%] rounded-lg bg-white px-3 py-2 text-zinc-900">
                          User accepts WhatsApp delivery.
                        </div>
                      </div>

                      <MiniWaveform />

                      <div className="grid gap-2">
                        {liveSignals.map((signal) => (
                          <div key={signal.label} className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2">
                            <span className="text-xs text-zinc-500">{signal.label}</span>
                            <span className={`truncate pl-4 text-xs font-medium ${signal.tone}`}>{signal.value}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-zinc-200 bg-white p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">AI decision stack</h2>
                    <p className="mt-1 text-xs text-zinc-500">How VIPER turns intent into action</p>
                  </div>
                  <Command className="h-4 w-4 text-zinc-400" />
                </div>

                <div className="mt-5 space-y-3">
                  {decisionStack.map((item, index) => (
                    <div key={item.step} className="rounded-lg border border-zinc-200 p-4">
                      <div className="flex items-start gap-3">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-950 text-xs font-semibold text-white">
                          {index + 1}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-3">
                            <div className="text-sm font-semibold text-zinc-950">{item.step}</div>
                            <span className="text-xs font-medium text-emerald-700">{item.value}</span>
                          </div>
                          <p className="mt-1 text-xs leading-5 text-zinc-500">{item.detail}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <Button asChild className="mt-5 w-full rounded-lg bg-zinc-950 text-white hover:bg-zinc-800">
                  <Link href="/">
                    Test live assistant
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
              </div>
            </section>

            <section className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
              {agentLanes.map((lane) => (
                <div key={lane.name} className="rounded-lg border border-zinc-200 bg-white p-5">
                  <div className="flex items-center justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700">
                      <lane.icon className="h-5 w-5" />
                    </div>
                    <Zap className="h-4 w-4 text-amber-500" />
                  </div>
                  <div className="mt-5 text-base font-semibold text-zinc-950">{lane.name}</div>
                  <div className="mt-2 text-sm text-zinc-600">{lane.volume}</div>
                  <div className="mt-3 inline-flex rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                    {lane.result}
                  </div>
                </div>
              ))}
            </section>

            <section className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
              <div className="rounded-lg border border-zinc-200 bg-white">
                <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">Commercial action queue</h2>
                    <p className="mt-1 text-xs text-zinc-500">AI-detected opportunities from conversations and account behavior</p>
                  </div>
                  <Button variant="outline" size="sm" className="rounded-lg border-zinc-200 bg-white">
                    <Plus className="h-4 w-4" />
                    Add playbook
                  </Button>
                </div>

                <div className="divide-y divide-zinc-100">
                  {commercialQueue.map((item) => (
                    <div key={item.title} className="grid gap-4 px-5 py-4 md:grid-cols-[minmax(0,1fr)_180px_260px] md:items-center">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-zinc-950">{item.title}</div>
                        <div className="mt-1 text-xs text-zinc-500">{item.account}</div>
                      </div>
                      <span className="w-fit rounded-full border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-600">
                        AI recommended
                      </span>
                      <div className="text-sm text-zinc-700">{item.action}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-zinc-200 bg-white p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">Capability heatmap</h2>
                    <p className="mt-1 text-xs text-zinc-500">AI confidence by capability</p>
                  </div>
                  <Route className="h-4 w-4 text-zinc-400" />
                </div>

                <div className="mt-5 grid grid-cols-2 gap-3">
                  {capabilityHeatmap.map(([name, value]) => (
                    <div key={name} className="rounded-lg border border-zinc-200 bg-zinc-50 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-zinc-600">{name}</span>
                        <span className="text-xs font-semibold text-zinc-950">{value}</span>
                      </div>
                      <div className="mt-3 h-2 rounded-full bg-zinc-200">
                        <div className="h-2 rounded-full bg-zinc-950" style={{ width: value }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className="grid gap-5 xl:grid-cols-[420px_minmax(0,1fr)]">
              <div className="rounded-lg border border-zinc-200 bg-white p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">Channels as AI agents</h2>
                    <p className="mt-1 text-xs text-zinc-500">Each channel becomes a delivery surface for VIPER</p>
                  </div>
                  <RadioTower className="h-4 w-4 text-zinc-400" />
                </div>

                <div className="mt-5 space-y-3">
                  {channels.map((channel) => (
                    <div key={channel.label} className="flex items-center justify-between rounded-lg border border-zinc-200 p-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700">
                          <channel.icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-zinc-900">{channel.label}</div>
                          <div className="truncate text-xs text-zinc-500">{channel.detail}</div>
                        </div>
                      </div>
                      <span className="rounded-full border border-zinc-200 px-2.5 py-1 text-[11px] font-medium text-zinc-600">
                        {channel.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-zinc-200 bg-white">
                <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">AI business timeline</h2>
                    <p className="mt-1 text-xs text-zinc-500">Recent decisions, recoveries, and business events</p>
                  </div>
                  <Clock3 className="h-4 w-4 text-zinc-400" />
                </div>

                <div className="divide-y divide-zinc-100">
                  {[
                    ['Recovered offer rejection', 'Customer declined capability list; VIPER cleared offer state', 'Passed'],
                    ['Detected expansion signal', 'Enterprise account asked about scheduled reporting', 'Sales'],
                    ['Deflected support request', 'Payroll FAQ answered and linked to automation option', 'Support'],
                    ['Queued WhatsApp integration', 'Channel pilot recommended for high-volume teams', 'Channel'],
                  ].map(([title, detail, tag]) => (
                    <div key={title} className="grid gap-3 px-5 py-4 md:grid-cols-[minmax(0,1fr)_120px] md:items-center">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-zinc-900">{title}</div>
                        <div className="mt-1 truncate text-xs text-zinc-500">{detail}</div>
                      </div>
                      <div className="flex items-center gap-2 text-xs font-medium text-zinc-700">
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        {tag}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className="rounded-lg border border-zinc-200 bg-white p-5">
              <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-950">Launch an AI-assisted commercial playbook</h2>
                  <p className="mt-1 max-w-3xl text-xs leading-5 text-zinc-500">
                    Use VIPER to detect customer intent, trigger account actions, answer support questions, and deliver follow-ups across chat, WhatsApp, email, or Telegram.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button asChild variant="outline" className="rounded-lg border-zinc-200 bg-white">
                    <Link href="/dashboard/capabilities">
                      Configure capability
                    </Link>
                  </Button>
                  <Button asChild className="rounded-lg bg-zinc-950 text-white hover:bg-zinc-800">
                    <Link href="/">
                      <Play className="h-4 w-4" />
                      Try in chat
                    </Link>
                  </Button>
                </div>
              </div>
            </section>
          </div>
        </section>
      </main>
    </div>
  );
}
