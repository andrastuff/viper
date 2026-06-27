// ============================================================
// TRADING MANAGER SKILL — Control Surface (Phase 2)
// ============================================================
// Kontrol bot trading goal-based Binance Futures: buat goal, konfirmasi, start,
// stop, pause, resume, status. SEMUA logika trading hidup di lib/trading_manager/.
//
// Konfirmasi TANPA mengubah pipeline: draft session = state pending; "Mulai?" via
// offer (nextRefine) → user "ya" → re-run skill dengan action=start.
//
// Phase 2 = control surface saja. Runner/eksekusi (Phase 4–8) belum dipasang.
// ============================================================

import type { PipelineInput } from '../types';
import type { ApiHandlerFn, InternalSkillMetadata, InternalSkillModule } from '../types/internal-skill.types';
import { parseGoal, describeGoalErrors } from './lib/trading_manager/goal';
import { sessionStore } from './lib/trading_manager/session-store';
import { isTradingSessionMonitoring, startTradingSession, stopTradingSession } from './lib/trading_manager/runtime';
import { computeWinRate } from './lib/trading_manager/pnl-monitor';
import type { Order, Position, RiskDecisionAudit, Session } from './lib/trading_manager/types';
import { isTradingManagerModeActive, TRADING_MANAGER_MODE } from '../utils/trading-manager-mode-guard.util';

export const tradingManagerSkill: InternalSkillMetadata = {
  name: 'Trading Manager',
  slug: 'trading_manager',
  description: 'Kelola bot trading goal-based Binance Futures (testnet/paper): buat goal target profit & max loss, mulai, hentikan, pause, dan cek PnL/posisi.',
  handlerKey: 'handleTradingManager',
  version: '1.0.0',
  tags: ['trading', 'bot', 'futures', 'binance', 'pnl', 'goal'],
  category: 'automation',
  isHidden: false,
  capabilities: {
    actionTypes: ['trading', 'bot_control', 'session_management'],
    outputFormats: ['summary', 'session_status'],
    triggers: [
      'buat bot trading', 'bikin bot trading', 'bot trading', 'trading bot',
      'buat trading goal', 'target profit', 'goal trading',
      'mulai trading', 'jalankan bot trading', 'start trading',
      'stop trading', 'hentikan trading', 'pause trading', 'resume trading', 'lanjutkan trading',
      'pnl saya', 'berapa pnl', 'progress trading', 'posisi trading', 'posisi saya',
      'status trading', 'sesi trading', 'kenapa bot open', 'kenapa open posisi',
      'winrate', 'win rate', 'berapa win rate',
      'lihat risk manager', 'jelaskan risk posisi saya', 'risk posisi saya',
      'trailing stop', 'trailing sl',
      'partial tp', 'scale out', 'tp bertingkat',
      'help trading manager', 'bantuan trading manager', 'command trading manager'
    ],
    context: ['trading', 'bot_management'],
    priority: 8,
    requiresData: false,
    modeOnly: true,
    requiredGodMode: TRADING_MANAGER_MODE,
  },
  paramSchema: [
    { name: 'action', type: 'string', description: 'create|start|stop|pause|resume|status|why|help', isRequired: false, label: 'Action', order: 1 },
    {
      name: 'target_profit',
      type: 'number',
      description: 'Target profit USDT',
      isRequired: false,
      label: 'Target Profit (USDT)',
      order: 2,
      config: { aliases: ['target profit', 'target', 'profit target', 'profit', 'untung'] }
    },
    {
      name: 'max_loss',
      type: 'number',
      description: 'Batas rugi maksimal USDT (WAJIB)',
      isRequired: false,
      label: 'Max Loss (USDT)',
      order: 3,
      config: { aliases: ['max loss', 'maximum loss', 'batas rugi', 'rugi maksimal', 'kerugian maksimal', 'loss', 'rugi'] }
    },
    {
      name: 'take_profit_per_trade',
      type: 'number',
      description: 'Target TP per open/posisi dalam USDT',
      isRequired: false,
      label: 'TP per Open (USDT)',
      order: 4,
      config: {
        aliases: ['tp', 'take profit', 'target profit', 'profit', 'untung'],
        contextTerms: ['per open', 'tiap open', 'per posisi', 'tiap posisi', 'per trade', 'tiap trade', 'per entry', 'tiap entry']
      }
    },
    {
      name: 'leverage',
      type: 'number',
      description: 'Leverage maksimal',
      isRequired: false,
      label: 'Leverage',
      order: 5,
      config: { aliases: ['leverage', 'lev'] }
    },
    {
      name: 'mode', type: 'select', description: 'paper|testnet|live', isRequired: false, defaultValue: 'testnet', label: 'Mode', order: 6,
      config: { options: [{ label: 'Paper', value: 'paper' }, { label: 'Testnet', value: 'testnet' }] }
    },
    {
      name: 'market', type: 'select', description: 'stable|volatile (WAJIB)', isRequired: false, label: 'Market', order: 7,
      config: {
        options: [{ label: 'Stable', value: 'stable' }, { label: 'Volatile', value: 'volatile' }],
        aliases: ['market', 'pasar', 'market mode', 'jenis pasar', 'stable', 'volatile', 'stabil', 'volatil']
      }
    },
    { name: 'session_id', type: 'string', description: 'ID sesi target (internal)', isRequired: false, label: 'Session ID', order: 8, isHidden: true },
  ],
};

type Command = 'create' | 'start' | 'stop' | 'pause' | 'resume' | 'status' | 'why' | 'help';

function detectCommand(text: string, params: Record<string, any>): Command {
  const a = String(params.action || '').toLowerCase();
  if (['create', 'start', 'stop', 'pause', 'resume', 'status', 'why', 'help'].includes(a)) return a as Command;

  const t = String(text || '').toLowerCase();
  const isGoalCreation =
    /\b(buat|bikin|create|setup|set up)\b.*\b(bot trading|trading bot|trading goal|goal trading)\b/.test(t) ||
    (
      /\b(target|max loss|maximum loss|batas rugi|market|pasar|leverage|lev)\b/.test(t) &&
      /\b(bot trading|trading bot|trading goal|goal trading|market stable|market volatile|pasar stable|pasar volatile)\b/.test(t)
    );
  if (isGoalCreation) return 'create';

  if (/\b(help|bantuan|command|perintah)\b.*\b(trading manager|trading|bot trading)\b/.test(t)) return 'help';
  if (/^(stop|hentikan|berhenti)(\s+(trading|bot|sesi|session|bot trading))?\b/.test(t)) return 'stop';
  if (/^(pause|jeda)(\s+(trading|bot|sesi|session|bot trading))?\b/.test(t)) return 'pause';
  if (/^(resume|lanjut|lanjutkan)(\s+(trading|bot|sesi|session|bot trading))?\b/.test(t)) return 'resume';
  if (/^(mulai|jalankan|start)(\s+(trading|bot|sesi|session|bot trading))?\b/.test(t)) return 'start';
  if (/\b(risk manager|risk posisi|kenapa bot open|kenapa open posisi)\b/.test(t)) return 'why';
  if (/\b(pnl|profit|rugi|posisi|status|progress)\b/.test(t)) return 'status';
  if (/\bkenapa\b/.test(t)) return 'why';
  return 'create';
}

function summarizeGoal(s: Session) {
  return {
    sessionId: s.id,
    mode: s.mode,
    marketMode: s.goal.marketMode,
    entryAggression: s.goal.entryAggression,
    status: s.status,
    target: s.goal.targetProfitUSDT,
    maxLoss: s.goal.maxDailyLossUSDT,
    takeProfitPerTrade: s.goal.takeProfitPerTradeUSDT,
    leverage: s.goal.maxLeverage,
    symbols: s.goal.allowedSymbols,
    expiresAt: s.goal.expiresAt,
    trailingStop: s.goal.trailingStop?.enabled ? {
      breakevenAtR: s.goal.trailingStop!.breakevenAtR,
      trailAtR: s.goal.trailingStop!.trailAtR,
      trailAtrMult: s.goal.trailingStop!.trailAtrMult,
    } : undefined,
  };
}

function buildStatusRefine() {
  return {
    label: 'Lihat status trading',
    suggestedText: 'Mau saya tampilkan ringkasan status trading saat ini?',
    reason: 'Sesi trading sudah aktif dan user mungkin ingin memantau progress.',
    paramsPatch: { action: 'status' },
  };
}

function formatGoalSummary(s: Session): string {
  const tp = s.goal.takeProfitPerTradeUSDT != null
    ? ` TP per open: ${s.goal.takeProfitPerTradeUSDT} USDT.`
    : '';

  const mm = s.goal.marketMode ? ` Market: ${s.goal.marketMode}${s.goal.entryAggression ? ` (${s.goal.entryAggression})` : ''}.` : '';
  const symInfo = s.goal.marketMode === 'volatile'
    ? ' Simbol: dipilih otomatis (top coin teraktif) saat mulai.'
    : ` Simbol: ${s.goal.allowedSymbols.join(', ')}.`;

  const extras: string[] = [];
  if (s.goal.trailingStop?.enabled) extras.push('Trailing stop: ON (breakeven 0.5R, trail ATR 2×).');
  if (s.goal.partialTakeProfit?.enabled) {
    const lvls = s.goal.partialTakeProfit.levels.map(l => `${Math.round(l.closeFraction * 100)}% @ ${l.rMultiple}R`).join(', ');
    extras.push(`Partial TP: ${lvls}${s.goal.partialTakeProfit.breakevenAfterFirstTp ? ' + SL→breakeven' : ''}.`);
  }
  if (s.goal.maxDrawdownFromPeakPct) extras.push(`Max drawdown: ${s.goal.maxDrawdownFromPeakPct}% dari peak.`);

  return [
    `Draft goal trading siap: target ${s.goal.targetProfitUSDT} USDT, max loss ${s.goal.maxDailyLossUSDT} USDT, leverage ${s.goal.maxLeverage}x, mode ${s.goal.mode}.`,
    mm,
    tp,
    symInfo,
    ...extras,
  ].map(part => part.trim()).filter(Boolean).join(' ');
}

function tradingHelpPayload() {
  return {
    kind: 'trading_help',
    success: true,
    commands: [
      // ── Buat sesi (market WAJIB: stable | volatile) ──
      {
        command: 'buat bot trading target 5 usdt max loss 1 usdt leverage 3x mode testnet market stable tp 1 dolar per open',
        purpose: 'Stable (winrate tinggi, coin major, selektif). Market WAJIB. Max loss WAJIB; TP per open opsional.'
      },
      {
        command: 'buat bot trading target 10 usdt max loss 5 usdt leverage 25x market volatile',
        purpose: 'Volatile: robot scan seluruh pasar & pilih top-3 coin paling aktif. Leverage custom (≤50x testnet).'
      },
      {
        command: 'buat bot trading target 3 usdt max loss 1 usdt mode paper market stable',
        purpose: 'Mode paper (simulasi penuh harga live, tanpa kirim order).'
      },
      {
        command: 'buat bot trading target 5 usdt max loss 2 usdt market volatile kontrarian',
        purpose: 'Tambahan kontrarian/reverse: arah sinyal dibalik (LONG↔SHORT).'
      },
      {
        command: 'buat bot trading target 5 usdt max loss 2 usdt trailing stop',
        purpose: 'Trailing stop aktif: SL otomatis geser ke breakeven (0.5R) lalu trailing ATR (2× ATR) saat profit.'
      },
      {
        command: 'buat bot trading target 10 usdt max loss 5 usdt max drawdown 30',
        purpose: 'Stop sesi kalau PnL turun 30% dari titik tertinggi (lock profit).'
      },
      {
        command: 'buat bot trading target 5 usdt max loss 2 usdt partial tp',
        purpose: 'Partial take-profit: 50% @ 1R, 50% @ 2R + SL otomatis ke breakeven setelah TP pertama.'
      },
      { command: 'ya', purpose: 'Mulai draft sesi terakhir saat ada offer "Mulai sesi trading".' },
      // ── Monitoring ──
      { command: 'status trading saya', purpose: 'Status sesi: PnL, progress target, jumlah posisi & order, monitor aktif/tidak.' },
      { command: 'pnl saya', purpose: 'Ringkasan PnL (realized + unrealized) vs target & max loss.' },
      { command: 'posisi trading saya', purpose: 'Daftar posisi terbuka yang sedang dipantau.' },
      // ── Penjelasan keputusan ──
      {
        command: 'kenapa bot open posisi',
        purpose: 'Alasan DETAIL entry: strategi, indikator, tren 1h/4h, sentimen (funding/OI/long-short), catatan adaptif, dan risk/reward. (Sama dengan "lihat risk manager".)'
      },
      // ── Kontrol sesi ──
      { command: 'pause trading', purpose: 'Jeda runner monitoring sesi aktif.' },
      { command: 'resume trading', purpose: 'Lanjutkan sesi yang dijeda.' },
      { command: 'stop trading', purpose: 'Hentikan sesi aktif + tutup posisi.' },
    ],
    summary: [
      'Trading Manager hanya aktif di mode `/trading manager`.',
      'Kirim command trading di dalam mode ini.',
      'Keluar dengan `/exit` atau `keluar trading`.',
      '',
      'Trading Manager - scalping 15m, prioritas winrate tinggi. Command utama:',
      '1. Buat sesi: `buat bot trading target 5 usdt max loss 1 usdt leverage 25x mode testnet market stable tp 1 dolar per open`.',
      '   Parameter WAJIB: target, max loss, dan MARKET (stable | volatile). Leverage custom ≤50x (testnet/paper).',
      '   - stable = coin major, entry selektif winrate tinggi. volatile = robot scan & pilih top-3 coin paling aktif.',
      '2. Fitur entry/risk opsional:',
      '   - `trailing stop` = SL geser ke breakeven lalu trailing ATR saat profit.',
      '   - `partial tp` = take profit bertahap 50% @ 1R, 50% @ 2R + SL ke breakeven setelah TP pertama.',
      '   - `max drawdown 30` = stop sesi kalau PnL turun 30% dari peak.',
      '   - `kontrarian` = mode reverse LONG/SHORT untuk volatile reversal.',
      '3. Mulai draft: jawab `ya` pada offer mulai sesi.',
      '4. Monitoring: `status trading saya`, `pnl saya`, `posisi trading saya`.',
      '5. Penjelasan keputusan: `kenapa bot open posisi` atau `lihat risk manager`.',
      '6. Kontrol sesi: `pause trading`, `resume trading`, `stop trading`.',
      'Bot otomatis menimbang regime volatilitas, tren multi-timeframe, sentimen futures, dan pembelajaran adaptif dari hasil trade.',
    ].join('\n'),
    recommendation: {
      messageHints: [
        'Tampilkan command trading manager sebagai daftar ringkas dikelompokkan (buat / monitoring / penjelasan / kontrol).',
        'Tegaskan: max loss WAJIB; mode live tidak diizinkan parser saat ini; paper = simulasi, testnet = order signed uang palsu.',
        'Sebutkan analisa otomatis (tren MTF, sentimen futures, pembelajaran adaptif) berjalan tanpa command khusus.',
      ],
    },
  };
}

function statusView(s: Session) {
  const monitorRunning = isTradingSessionMonitoring(s.id);
  const totalPnlUSDT = (s.realizedPnlUSDT || 0) + (s.unrealizedPnlUSDT || 0);
  const progressPercent = s.goal.targetProfitUSDT > 0
    ? Math.max(0, Math.min(100, (totalPnlUSDT / s.goal.targetProfitUSDT) * 100))
    : 0;
  const drawdownUsedPercent = s.goal.maxDailyLossUSDT > 0 && totalPnlUSDT < 0
    ? Math.max(0, Math.min(100, (Math.abs(totalPnlUSDT) / s.goal.maxDailyLossUSDT) * 100))
    : 0;
  const wr = computeWinRate(s.tradeHistory);

  return {
    sessionId: s.id,
    status: s.status,
    monitorRunning,
    mode: s.mode,
    realizedPnlUSDT: s.realizedPnlUSDT,
    unrealizedPnlUSDT: s.unrealizedPnlUSDT,
    totalPnlUSDT,
    progressPercent,
    drawdownUsedPercent,
    remainingToTargetUSDT: Math.max(0, s.goal.targetProfitUSDT - totalPnlUSDT),
    tradeCount: s.tradeCount,
    target: s.goal.targetProfitUSDT,
    maxLoss: s.goal.maxDailyLossUSDT,
    takeProfitPerTrade: s.goal.takeProfitPerTradeUSDT,
    leverage: s.goal.maxLeverage,
    symbols: s.goal.allowedSymbols,
    positionsCount: s.positions.length,
    ordersCount: s.orders.length,
    positions: s.positions,
    lastOrder: s.orders[s.orders.length - 1] || null,
    startedAt: s.startedAt,
    stoppedAt: s.stoppedAt,
    stopReason: s.stopReason,
    expiresAt: s.goal.expiresAt,
    updatedAt: s.updatedAt,
    winRate: {
      total: wr.totalTrades,
      wins: wr.wins,
      losses: wr.losses,
      rate: wr.winRate,
      avgWin: wr.avgWinUSDT,
      avgLoss: wr.avgLossUSDT,
      profitFactor: wr.profitFactor,
      consecutiveWins: wr.consecutiveWins,
      consecutiveLosses: wr.consecutiveLosses,
    },
  };
}

// #6 Label sumber PnL agar user tak tertipu angka estimasi.
function pnlSourceLabel(mode: string): string {
  if (mode === 'live') return 'sumber: akun Binance LIVE (realized rekonsiliasi userTrades; unrealized = last price, bisa beda dari mark price Binance)';
  if (mode === 'testnet') return 'sumber: testnet — realized sebagian rekonsiliasi bursa, sebagian estimasi feed; unrealized = last price';
  return 'sumber: SIMULASI paper (bukan akun/uang nyata)';
}

function statusSummary(s: Session): string {
  const view = statusView(s);
  const total = Number(view.totalPnlUSDT || 0).toFixed(4);
  const realized = Number(view.realizedPnlUSDT || 0).toFixed(4);
  const unrealized = Number(view.unrealizedPnlUSDT || 0).toFixed(4);
  const wrInfo = view.winRate.total > 0
    ? ` Win rate: ${view.winRate.wins}W/${view.winRate.losses}L (${(view.winRate.rate * 100).toFixed(0)}%)${view.winRate.total >= 5 ? `, profit factor ${view.winRate.profitFactor === Infinity ? '∞' : view.winRate.profitFactor.toFixed(2)}` : ''}.`
    : '';
  return [
    `Status trading: ${view.status} (${view.mode}).`,
    `Monitor: ${view.monitorRunning ? 'aktif' : 'tidak aktif'}.`,
    `PnL total: ${total} USDT; realized ${realized}, unrealized ${unrealized} (${pnlSourceLabel(view.mode)}).`,
    `Progress target: ${view.progressPercent.toFixed(1)}% dari ${view.target} USDT.`,
    `Posisi terbuka: ${view.positionsCount}; order tercatat: ${view.ordersCount}.`,
    wrInfo,
  ].join(' ');
}

function fallbackRiskDecision(pos: Position, order?: Order): RiskDecisionAudit {
  const entryPrice = pos.entryPrice || order?.avgFillPrice || order?.price || 0;
  const quantity = pos.quantity || order?.quantity || 0;
  const riskPerUnit = Math.abs(entryPrice - pos.stopLoss);
  const rewardPerUnit = Math.abs(pos.takeProfit - entryPrice);
  const riskUSDT = riskPerUnit * quantity;
  const rewardUSDT = rewardPerUnit * quantity;
  return {
    source: 'risk_manager',
    approved: true,
    symbol: pos.symbol,
    side: pos.side,
    confidence: order?.riskDecision?.confidence ?? 0,
    entryPrice,
    stopLoss: pos.stopLoss,
    takeProfit: pos.takeProfit,
    quantity,
    leverage: pos.leverage,
    riskPerUnit,
    riskUSDT,
    rewardUSDT,
    riskRewardRatio: riskUSDT > 0 ? rewardUSDT / riskUSDT : 0,
    notionalUSDT: entryPrice * quantity,
    stopDistancePct: entryPrice > 0 ? (riskPerUnit / entryPrice) * 100 : 0,
    takeProfitDistancePct: entryPrice > 0 ? (rewardPerUnit / entryPrice) * 100 : 0,
    rationale: order?.reason ? [order.reason] : [],
    createdAt: pos.openedAt,
  };
}

function riskManagerView(s: Session) {
  const lastOrdersBySymbol = new Map<string, Order>();
  for (const order of s.orders) {
    if (order.status === 'filled') lastOrdersBySymbol.set(order.symbol, order);
  }

  const positions = s.positions.map((pos) => {
    const order = lastOrdersBySymbol.get(pos.symbol);
    const riskDecision = pos.riskDecision || order?.riskDecision || fallbackRiskDecision(pos, order);
    return {
      symbol: pos.symbol,
      side: pos.side,
      entryPrice: pos.entryPrice,
      quantity: pos.quantity,
      leverage: pos.leverage,
      stopLoss: pos.stopLoss,
      takeProfit: pos.takeProfit,
      unrealizedPnlUSDT: pos.unrealizedPnlUSDT,
      riskDecision,
    };
  });

  const lastOrder = s.orders[s.orders.length - 1] || null;
  return {
    sessionId: s.id,
    status: s.status,
    mode: s.mode,
    hasOpenPositions: positions.length > 0,
    positions,
    lastOrder: lastOrder ? {
      id: lastOrder.id,
      symbol: lastOrder.symbol,
      side: lastOrder.side,
      quantity: lastOrder.quantity,
      price: lastOrder.avgFillPrice || lastOrder.price,
      stopLoss: lastOrder.stopLoss,
      takeProfit: lastOrder.takeProfit,
      riskDecision: lastOrder.riskDecision,
      reason: lastOrder.reason,
    } : null,
    riskPolicy: s.risk,
  };
}

function riskSummary(s: Session): string {
  const view = riskManagerView(s);
  if (!view.positions.length) {
    return 'Belum ada posisi terbuka yang bisa dijelaskan oleh risk manager.';
  }
  return view.positions.map((pos) => {
    const r = pos.riskDecision;
    return [
      `${pos.symbol} ${pos.side}: entry ${r.entryPrice}, SL ${r.stopLoss}, TP ${r.takeProfit}, qty ${r.quantity}.`,
      `Risk sekitar ${r.riskUSDT.toFixed(4)} USDT, reward sekitar ${r.rewardUSDT.toFixed(4)} USDT, R:R ${r.riskRewardRatio.toFixed(2)}.`,
      `Notional sekitar ${r.notionalUSDT.toFixed(2)} USDT, leverage ${r.leverage}x, confidence ${(r.confidence * 100).toFixed(0)}%.`,
      r.rationale.length ? `Alasan sinyal: ${r.rationale.join('; ')}` : 'Alasan sinyal tidak tersimpan lengkap untuk posisi ini.',
    ].join(' ');
  }).join('\n');
}

export const handleTradingManager: ApiHandlerFn = async (params: Record<string, any>, context?: PipelineInput) => {
  if (!context?.user_id || !context?.app_name) {
    return { kind: 'trading_error', success: false, summary: 'Konteks user/app tidak tersedia.' };
  }
  if (!isTradingManagerModeActive(context, params)) {
    return {
      kind: 'trading_mode_required',
      success: false,
      summary: 'Trading Manager hanya bisa digunakan setelah masuk mode `/trading manager`.',
      recommendation: { messageHints: ['Jangan menjalankan trading manager di luar god mode trading. Arahkan user memakai `/trading manager`.'] },
    };
  }
  const userId = context.user_id;
  const appName = context.app_name;
  const text = context.text || '';
  const command = detectCommand(text, params);

  if (command === 'help') {
    return tradingHelpPayload();
  }

  // ── STATUS / WHY ─────────────────────────────────────────
  if (command === 'status' || command === 'why') {
    const s = sessionStore.active(userId, appName) || sessionStore.list(userId, appName)[0];
    if (!s) {
      return {
        kind: 'trading_status', success: true, hasSession: false,
        summary: 'Belum ada sesi trading yang tercatat untuk user/app ini.',
        recommendation: { messageHints: ['Belum ada sesi trading. Sampaikan user bisa membuat dengan target & max loss.'] },
      };
    }
    if (command === 'why') {
      return {
        kind: 'trading_risk_explanation',
        success: true,
        hasSession: true,
        risk: riskManagerView(s),
        summary: riskSummary(s),
        recommendation: { messageHints: [
          'Jelaskan bahwa angka SL, TP, quantity, dan risk/reward berasal dari risk manager deterministik, bukan keputusan bebas LLM.',
          'Jika riskDecision kosong pada posisi lama, jelaskan bahwa sebagian data adalah rekonstruksi dari posisi/order lokal.',
          'Jangan memberikan saran finansial baru; hanya jelaskan keputusan bot yang sudah terjadi.',
        ] },
      };
    }
    return {
      kind: 'trading_status', success: true, hasSession: true, status: statusView(s), summary: statusSummary(s),
      recommendation: { messageHints: [
        'Laporkan status sesi, total PnL, progress target, jumlah posisi, dan jumlah order secara natural.',
        'Sertakan win rate (W/L + %) dan profit factor bila ≥5 trade. Sebut juga avg win/loss.',
        'Ringkas dan jelas.',
      ] },
    };
  }

  // ── STOP / PAUSE / RESUME ────────────────────────────────
  if (command === 'stop' || command === 'pause' || command === 'resume') {
    const s = sessionStore.active(userId, appName);
    if (!s) {
      return { kind: 'trading_status', success: true, hasSession: false,
        recommendation: { messageHints: ['Tidak ada sesi trading aktif untuk dihentikan/dijeda.'] } };
    }
    if (command === 'stop') {
      stopTradingSession(s.id);            // hentikan loop runner
      const stopped = sessionStore.stop(s.id, 'manual');
      return { kind: 'trading_stopped', success: true, session: summarizeGoal(stopped!),
        recommendation: { messageHints: ['Konfirmasi sesi trading dihentikan dengan aman; posisi simulasi ditutup.'] } };
    }
    if (command === 'pause') {
      stopTradingSession(s.id);
      const updated = sessionStore.setStatus(s.id, 'paused');
      return { kind: 'trading_paused', success: true, session: summarizeGoal(updated!), monitorRunning: false,
        recommendation: { messageHints: ['Konfirmasi sesi dijeda. Runner monitoring dimatikan sampai user resume.'] } };
    }

    const running = sessionStore.setStatus(s.id, 'running');
    const start = await startTradingSession(running!);
    return { kind: 'trading_resumed', success: true, session: summarizeGoal(running!), monitorRunning: true, effectiveMode: start.effectiveMode,
      nextRefine: buildStatusRefine(),
      recommendation: { messageHints: [`Konfirmasi sesi dilanjutkan dan monitoring aktif kembali. Mode eksekusi: ${start.effectiveMode}.`] } };
  }

  // ── START (konfirmasi diterima) ──────────────────────────
  if (command === 'start') {
    const sid = String(params.session_id || '');
    const draft = (sid && sessionStore.get(sid)) || sessionStore.list(userId, appName, 'draft')[0];
    if (!draft) {
      return { kind: 'trading_status', success: true, hasSession: false,
        recommendation: { messageHints: ['Tidak ada draft sesi untuk dimulai. Minta user membuat goal dulu.'] } };
    }
    const running = sessionStore.setStatus(draft.id, 'running');
    // Wiring runtime: connect market-data + start loop background. Mode efektif tergantung
    // kredensial: testnet (order signed) bila key ada, else turun ke paper (simulasi) yang aman.
    let start: Awaited<ReturnType<typeof startTradingSession>>;
    try {
      start = await startTradingSession(running!);
    } catch (err: any) {
      // #4 Hard-fail (mis. live-on-testnet feed) → batalkan start, balikkan ke draft, lapor jujur.
      sessionStore.setStatus(draft.id, 'draft');
      const msg = String(err?.message ?? err);
      return {
        kind: 'trading_start_rejected', success: false,
        recommendation: { messageHints: [
          msg.includes('live_feed_unsafe')
            ? '❌ Live DIBATALKAN demi keamanan: sumber harga/candle masih testnet. Set BINANCE_FUTURES_LIVE_REST & BINANCE_FUTURES_LIVE_WS ke mainnet (fapi.binance.com / fstream.binance.com) lalu coba lagi.'
            : `❌ Gagal memulai sesi: ${msg}`,
          'Sesi dikembalikan ke draft; tidak ada order yang dikirim.',
        ] },
      };
    }
    const modeHint =
      start.effectiveMode === 'live'
        ? '🚨 PERINGATAN: ini LIVE — order signed di Binance MAINNET memakai UANG ASLI. Risiko penuh di user.'
        : start.effectiveMode === 'testnet'
          ? 'Jujur: ini TESTNET — order signed nyata di Binance testnet (uang palsu, bukan uang asli).'
          : 'Jujur: ini SIMULASI (paper) — belum mengirim order ke bursa.';
    return {
      kind: 'trading_started', success: true, session: summarizeGoal(running!),
      effectiveMode: start.effectiveMode, downgraded: start.downgraded,
      nextRefine: buildStatusRefine(),
      recommendation: { messageHints: [
        `Konfirmasi sesi trading dimulai; loop aktif memakai harga pasar live, mode eksekusi: ${start.effectiveMode}.`,
        'Bot akan scan simbol, evaluasi strategi, lalu buka/tutup posisi sesuai sinyal + risk.',
        modeHint,
        start.downgraded
          ? `Catatan: mode ${running!.mode} diminta tapi gate/kredensial belum siap, jadi otomatis turun ke PAPER demi keamanan. (live butuh TRADING_LIVE_ENABLED=true + BINANCE_FUTURES_LIVE_API_KEY/SECRET; testnet butuh kredensial testnet.)`
          : 'Setiap aksi bot (buka/tutup/target/stop) akan dikirim sebagai notifikasi ke chat ini.',
        'Cek "pnl saya" kapan saja untuk progress.',
      ] },
    };
  }

  // ── CREATE (default) → parse goal + draft + offer konfirmasi ──
  const { goal, errors } = parseGoal({ params, text });
  if (!goal) {
    return {
      kind: 'trading_goal_rejected', success: false, errors,
      recommendation: { messageHints: [
        `Goal belum lengkap/aman. Yang kurang: ${describeGoalErrors(errors)}.`,
        'Minta user melengkapi, tegaskan max loss WAJIB demi keamanan.',
      ] },
    };
  }

  // Market mode WAJIB (param terakhir): jika user belum sebut → tanyakan stable/volatile.
  if (!goal.marketMode) {
    return {
      kind: 'trading_goal_needs_market_mode', success: false,
      partialGoal: { target: goal.targetProfitUSDT, maxLoss: goal.maxDailyLossUSDT, leverage: goal.maxLeverage, mode: goal.mode },
      recommendation: { messageHints: [
        'Goal hampir lengkap, tinggal SATU parameter terakhir yang WAJIB: jenis pasar — "stable" atau "volatile".',
        'Jelaskan singkat: stable = coin major, entry selektif winrate tinggi; volatile = robot scan & pilih coin paling aktif, lebih agresif.',
        'Minta user menjawab, contoh: "stable" atau "volatile". Mereka bisa mengulang query lengkap dengan menambah "market volatile".',
      ] },
    };
  }

  const draft = sessionStore.create(userId, appName, goal);

  const offerExtras: string[] = [];
  if (goal.takeProfitPerTradeUSDT != null) offerExtras.push(`TP ${goal.takeProfitPerTradeUSDT} USDT per open`);
  if (goal.trailingStop?.enabled) offerExtras.push('trailing stop');
  if (goal.partialTakeProfit?.enabled) offerExtras.push('partial TP');
  const extraStr = offerExtras.length ? `, ${offerExtras.join(', ')}` : '';

  return {
    kind: 'trading_goal_draft', success: true, session: summarizeGoal(draft), summary: formatGoalSummary(draft),
    // Konfirmasi via offer (nextRefine): "ya" → re-run skill action=start.
    nextRefine: {
      label: 'Mulai sesi trading',
      suggestedText: `Mau saya mulai sesi trading ${goal.mode} ini sekarang (target ${goal.targetProfitUSDT} USDT, max loss ${goal.maxDailyLossUSDT} USDT${extraStr})?`,
      reason: 'Draft goal trading siap dijalankan.',
      paramsPatch: { action: 'start', session_id: draft.id },
    },
    recommendation: { messageHints: [
      'Ringkas draft goal (target, max loss, TP per open jika ada, leverage, mode, simbol, trailing stop, partial TP) dengan jelas.',
      goal.takeProfitPerTradeUSDT != null
        ? `Wajib sebutkan TP per open: ${goal.takeProfitPerTradeUSDT} USDT.`
        : 'Jika TP per open tidak ada, jangan sebutkan field TP per open.',
      goal.trailingStop?.enabled ? 'Sebutkan trailing stop AKTIF (breakeven 0.5R, trail ATR 2×).' : '',
      goal.partialTakeProfit?.enabled ? 'Sebutkan partial TP AKTIF (50% @ 1R, 50% @ 2R, SL→breakeven setelah TP pertama).' : '',
      'Tegaskan ini mode testnet/paper, bukan uang sungguhan.',
      'Tawarkan mulai lewat pertanyaan singkat (dari offer).',
    ].filter(Boolean) },
  };
};

export default {
  metadata: tradingManagerSkill,
  handler: handleTradingManager,
} as InternalSkillModule;
