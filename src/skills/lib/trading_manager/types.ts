// ============================================================
// TRADING MANAGER — TYPE CONTRACTS (Phase 0)
// ============================================================
// Kontrak tipe untuk skill trading goal-based Binance USD-M Futures.
// HANYA definisi tipe + default — TIDAK ada logika trading di sini.
//
// Prinsip keamanan yang tercermin di tipe:
//   - LlmSignal hanya ADVISORY (side/confidence/hint). Bukan angka uang final.
//   - TradeSignal (final) memuat stopLoss & quantity yang dihitung risk-manager,
//     BUKAN dari LLM.
// ============================================================

export type TradingMode = 'paper' | 'testnet' | 'live';
/** Karakter pasar yang dikejar (Tahap scalping): stable = selektif winrate tinggi; volatile = pasar agresif + cari coin aktif. */
export type MarketMode = 'stable' | 'volatile';
export type EntryAggression = 'strict' | 'balanced' | 'aggressive';
export type TradeSide = 'LONG' | 'SHORT';
export type OrderType = 'MARKET' | 'LIMIT';
export type OrderStatus = 'pending' | 'filled' | 'partial' | 'canceled' | 'rejected';
export type SessionStatus = 'draft' | 'running' | 'paused' | 'stopped';

export type StopReason =
  | 'target_hit'
  | 'loss_limit'
  | 'drawdown_limit'
  | 'max_trades'
  | 'expired'
  | 'manual'
  | 'error'
  | 'paused_restart';

// ============================================================
// GOAL & RISK
// ============================================================

/** Goal trading ternormalisasi dari permintaan user. */
export interface TradingGoal {
  targetProfitUSDT: number;        // WAJIB
  maxDailyLossUSDT: number;        // WAJIB (tanpa ini → tolak goal)
  maxTradesPerDay: number;
  maxLeverage: number;
  allowedSymbols: string[];
  mode: TradingMode;               // default 'testnet'
  marketMode?: MarketMode;         // scalping: stable | volatile (WAJIB di level skill; default stable utk sesi lama)
  entryAggression?: EntryAggression;
  reverseEntry?: boolean;          // balik side: LONG↔SHORT (kontrarian)
  adaptiveEntry?: boolean;         // belajar dari rugi beruntun → balik arah (default ON)
  stopWhenTargetHit: boolean;
  stopWhenLossHit: boolean;
  riskPerTradeUSDT?: number;       // budget risiko per trade (untuk sizing)
  takeProfitPerTradeUSDT?: number; // target reward per open/posisi
  expiresAt: string;               // ISO; default akhir hari
  trailingStop?: TrailingStopConfig;
  /** Maks drawdown dari PnL tertinggi sesi dalam %. 0 = nonaktif. Default 0. */
  maxDrawdownFromPeakPct?: number;
  /** Partial take-profit: scale out. Kosong = nonaktif. */
  partialTakeProfit?: PartialTakeProfitConfig;
}

/** Kebijakan risiko efektif — sumber kebenaran untuk semua guard & sizing. */
export interface RiskPolicy {
  maxLeverage: number;
  maxNotionalUSDT: number;
  maxConcurrentPositions: number;
  maxTradesPerDay: number;
  maxDailyLossUSDT: number;
  targetProfitUSDT: number;
  riskPerTradeUSDT: number;        // dipakai menghitung quantity dari jarak SL
  takeProfitPerTradeUSDT?: number; // bila ada, TP dihitung agar reward per trade mendekati nilai ini
  marketMode?: MarketMode;         // stable | volatile → menyetel threshold/SL/TP/size; undefined = legacy
  entryAggression?: EntryAggression;
  requireStopLoss: boolean;        // SELALU true
  trailingStop?: TrailingStopConfig;
  maxDrawdownFromPeakPct?: number;
  partialTakeProfit?: PartialTakeProfitConfig;
}

// ============================================================
// MARKET DATA & SIGNALS
// ============================================================

export interface Candle {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closeTime: number;
}

/**
 * Konteks posisi/sentimen futures (Tahap 1) — data yang TIDAK terlihat dari candle:
 * funding, open interest, rasio long/short crowd, & aliran taker agresif.
 * Diambil dari pasar NYATA (mainnet publik) walau eksekusi di testnet, karena sentimen
 * hanya bermakna di pasar asli. Semua opsional → snapshot tetap valid bila feed ini gagal.
 */
export interface PositioningContext {
  symbol: string;
  fundingRate?: number;             // funding terakhir (pecahan; 0.0001 = 0.01% / 8 jam)
  fundingAnnualizedPct?: number;    // perkiraan funding disetahunkan (%)
  openInterest?: number;            // OI terkini (base asset)
  openInterestChangePct?: number;   // %Δ OI pada window terakhir
  longShortAccountRatio?: number;   // >1 = lebih banyak akun LONG (crowd ritel)
  topTraderLongShortRatio?: number; // posisi top trader (smart money) — >1 = net long
  takerBuySellRatio?: number;       // >1 = taker beli lebih agresif
  takenAt: number;
}

/** Hasil satu trade yang sudah ditutup — untuk pembelajaran adaptif (Tahap 3). */
export interface TradeResult {
  symbol: string;
  side: TradeSide;
  net: number;        // realized net PnL trade ini (USDT); <0 = rugi
  reason: string;     // 'tp' | 'sl' | 'manual' | ...
  closedAt: number;
}

/** Ringkasan adaptif dari riwayat trade terbaru untuk satu simbol. */
export interface AdaptiveAnalysis {
  lossStreak: number;        // rugi beruntun terbaru (sisi sama)
  streakSide?: TradeSide;    // sisi yang berulang rugi
  recommendFlip: boolean;    // true bila lossStreak ≥ ambang → balik arah
  note: string;              // ringkasan manusiawi
}

/** Regime volatilitas 15m (deterministik) — untuk filter scalping. */
export interface MarketRegime {
  mode: 'calm' | 'normal' | 'hot';
  atrPct: number;              // ATR / harga * 100
  lastCandleBodyPct: number;   // |close-open| / open * 100
  lastCandleRangePct: number;  // (high-low) / open * 100
  volumeSpikeRatio?: number;   // volume terakhir / rata-rata 20
  reason: string[];
}

export type TrendDir = 'up' | 'down' | 'neutral';

/**
 * Tren multi-timeframe untuk scalper SHORT-TERM. `trendMid`/`trendHigh` = arah TF
 * konteks (default 5m & 15m, env TRADING_MTF_TF_MID/HIGH) — BUKAN 1h/4h (long-term).
 * Dipakai dua arah: konteks LLM (soft) + gerbang deterministik (hard). Opsional.
 */
export interface MtfTrend {
  symbol: string;
  trendMid: TrendDir;   // tren TF-mid (default 5m)
  trendHigh: TrendDir;  // tren TF-high (default 15m)
  emaMid?: { fast: number; slow: number };
  emaHigh?: { fast: number; slow: number };
  takenAt: number;
}

/** Snapshot pasar deterministik yang dikirim ke LLM (ringan, sudah diolah). */
export interface MarketSnapshot {
  symbol: string;
  timeframe: string;               // mis. '15m'
  lastPrice: number;
  markPrice: number;
  candles: Candle[];               // window terbatas
  indicators: {
    ema?: Record<string, number>;  // { '20': ..., '50': ... }
    rsi?: number;
    atr?: number;
    volume24hUSDT?: number;
  };
  positioning?: PositioningContext; // Tahap 1: sentimen/posisi futures (opsional)
  mtf?: MtfTrend;                    // Tahap 2: tren TF tinggi (opsional)
  recentOutcomes?: AdaptiveAnalysis; // Tahap 3: pembelajaran dari rugi beruntun (opsional)
  regime?: MarketRegime;             // Scalping: regime volatilitas 15m (opsional)
  marketMode?: MarketMode;           // Scalping: mode pasar sesi (stable|volatile) untuk konteks LLM
  entryAggression?: EntryAggression;
  takenAt: number;
}

/**
 * Usulan LLM — ADVISORY SAJA. LLM TIDAK menentukan sizing/SL final.
 * stopHint/takeProfitHint hanya saran; risk-manager yang memutuskan angka final.
 */
export interface LlmSignal {
  side: TradeSide | 'WAIT';
  confidence: number;              // 0..1
  entryType?: OrderType;           // saran tipe order (default MARKET)
  limitPriceHint?: number;         // harga limit bila entryType LIMIT
  stopHint?: number;               // saran harga stop (opsional)
  takeProfitHint?: number;         // saran harga TP (opsional)
  rationale: string[];
}

/** Sinyal final siap-eksekusi — stopLoss & quantity DIHITUNG risk-manager. */
export interface TradeSignal {
  symbol: string;
  side: TradeSide;
  entryType: OrderType;
  entryPrice?: number;             // untuk LIMIT
  stopLoss: number;                // FINAL (deterministik)
  takeProfit: number;              // FINAL (deterministik)
  quantity: number;                // FINAL sizing (deterministik)
  leverage: number;
  confidence: number;
  rationale: string[];
  invalidationReason?: string;
  /** Bila partialTakeProfit aktif: daftar level TP parsial (harga + fraksi). */
  partialTakeProfits?: { price: number; closeFraction: number }[];
}

export interface RiskDecisionAudit {
  source: 'risk_manager';
  approved: true;
  symbol: string;
  side: TradeSide;
  confidence: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  quantity: number;
  leverage: number;
  riskPerUnit: number;
  riskUSDT: number;
  rewardUSDT: number;
  riskRewardRatio: number;
  notionalUSDT: number;
  stopDistancePct: number;
  takeProfitDistancePct: number;
  rationale: string[];
  createdAt: number;
}

// ============================================================
// ORDERS, POSITIONS, SESSION
// ============================================================

export interface Order {
  id: string;
  sessionId: string;
  symbol: string;
  side: TradeSide;
  type: OrderType;
  price?: number;
  quantity: number;
  status: OrderStatus;
  stopLoss?: number;
  takeProfit?: number;
  filledQty: number;
  avgFillPrice?: number;
  reason?: string;
  riskDecision?: RiskDecisionAudit;
  createdAt: number;
  updatedAt: number;
}

/** Konfigurasi trailing stop per sesi (bagian dari goal/risk). */
export interface TrailingStopConfig {
  enabled: boolean;
  /** N × riskPerUnit: saat harga capai level ini, SL→entry (breakeven). Default 0.5. */
  breakevenAtR: number;
  /** N × riskPerUnit: saat harga capai level ini, SL trailing ATR aktif. Default 1.0. */
  trailAtR: number;
  /** Jarak trailing N × ATR di belakang harga terbaik. Default 2.0. */
  trailAtrMult: number;
}

/** State trailing stop yang melekat ke satu posisi. */
export interface TrailingStopState {
  activated: boolean;
  breakevenReached: boolean;
  trailActive: boolean;
  trailPrice?: number;
  /** Harga terbaik yang pernah disentuh (LONG=tertinggi, SHORT=terendah). */
  bestPrice?: number;
}

/** Konfigurasi partial take-profit: scale out di beberapa level R. */
export interface PartialTakeProfitConfig {
  enabled: boolean;
  /** Level TP: rMultiple = N × riskPerUnit dari entry. closeFraction = porsi yang ditutup. */
  levels: { rMultiple: number; closeFraction: number }[];
  /** Geser SL ke breakeven setelah TP pertama kena. Default true. */
  breakevenAfterFirstTp: boolean;
}

/** State partial TP yang melekat ke satu posisi. */
export interface PartialTpState {
  levels: { price: number; closeFraction: number; hit: boolean }[];
  /** Quantity tersisa setelah partial close (mulai = total quantity). */
  remainingQuantity: number;
}

export interface Position {
  symbol: string;
  side: TradeSide;
  entryPrice: number;
  quantity: number;
  leverage: number;
  stopLoss: number;
  takeProfit: number;
  unrealizedPnlUSDT: number;
  riskDecision?: RiskDecisionAudit;
  trailingStop?: TrailingStopState;
  partialTp?: PartialTpState;
  openedAt: number;
}

export interface Session {
  id: string;
  userId: string;
  appName: string;
  mode: TradingMode;
  status: SessionStatus;
  goal: TradingGoal;
  risk: RiskPolicy;
  positions: Position[];
  orders: Order[];
  tradeHistory?: TradeResult[];    // Tahap 3: hasil trade tertutup (untuk adaptif)
  realizedPnlUSDT: number;
  /** PnL tertinggi yang pernah dicapai sesi ini (untuk drawdown-limit trailing). */
  peakRealizedPnlUSDT: number;
  unrealizedPnlUSDT: number;
  tradeCount: number;
  startedAt?: number;
  stoppedAt?: number;
  stopReason?: StopReason;
  createdAt: number;
  updatedAt: number;
}

export type TradingEventType =
  | 'session.started'
  | 'session.updated'
  | 'signal.detected'
  | 'order.created'
  | 'position.updated'
  | 'goal.hit'
  | 'loss_limit.hit'
  | 'drawdown_limit.hit'
  | 'session.stopped';

export interface TradingEvent {
  type: TradingEventType;
  sessionId: string;
  at: number;
  data?: Record<string, unknown>;
}

// ============================================================
// DEFAULTS (P0.4) — konservatif & testnet-first
// ============================================================

export const RISK_DEFAULTS = {
  mode: 'testnet' as TradingMode,
  maxLeverage: 50,                  // cap leverage paper/testnet (custom 25x/30x dihormati); live via env
  maxDailyLossUSDT: 5,
  maxTradesPerDay: 10,
  maxConcurrentPositions: 4,        // eksposur konkuren (4 posisi paralel)
  riskPerTradeUSDT: 1,              // budget risiko per trade konservatif
  requireStopLoss: true,
  allowedSymbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'],
  /** confidence minimum dari LLM untuk boleh entry */
  confidenceThreshold: 0.6,
} as const;

/** Validasi minimal sebuah goal aman untuk dijalankan (dipakai Phase 1/2). */
export type GoalValidationError =
  | 'missing_target_profit'
  | 'missing_max_loss'
  | 'invalid_leverage'
  | 'no_allowed_symbols'
  | 'live_not_allowed';
