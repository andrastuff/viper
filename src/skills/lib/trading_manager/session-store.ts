// ============================================================
// TRADING MANAGER — SESSION STORE (Phase 1)
// ============================================================
// Penyimpanan sesi trading: in-memory (singleton) + persist JSON file.
// V1 tanpa migrasi DB. Best-effort persistence (gagal tulis file TIDAK
// menggagalkan operasi — log saja).
// ============================================================

import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildRiskPolicy } from './goal';
import type { Session, SessionStatus, StopReason, TradingGoal } from './types';

const DEFAULT_FILE = join(process.cwd(), 'data', 'trading_sessions.json');

export class SessionStore {
  private sessions = new Map<string, Session>();
  private filePath: string;

  constructor(filePath: string = DEFAULT_FILE) {
    this.filePath = filePath;
    this.load();
  }

  // ── Persistence (best-effort) ──────────────────────────────

  private load(): void {
    try {
      if (!existsSync(this.filePath)) return;
      const raw = readFileSync(this.filePath, 'utf-8');
      const arr: Session[] = JSON.parse(raw);
      for (const s of arr) this.sessions.set(s.id, s);
    } catch {
      // korup/absen → mulai kosong, jangan crash
    }
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      writeFileSync(this.filePath, JSON.stringify([...this.sessions.values()], null, 2), 'utf-8');
    } catch {
      // non-blocking
    }
  }

  // ── CRUD ───────────────────────────────────────────────────

  create(userId: string, appName: string, goal: TradingGoal): Session {
    const now = Date.now();
    const session: Session = {
      id: `sess_${randomUUID()}`,
      userId,
      appName,
      mode: goal.mode,
      status: 'draft',
      goal,
      risk: buildRiskPolicy(goal),
      positions: [],
      orders: [],
      tradeHistory: [],
      realizedPnlUSDT: 0,
      peakRealizedPnlUSDT: 0,
      unrealizedPnlUSDT: 0,
      tradeCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.sessions.set(session.id, session);
    this.save();
    return session;
  }

  get(id: string): Session | undefined {
    return this.sessions.get(id);
  }

  list(userId: string, appName: string, status?: SessionStatus): Session[] {
    return [...this.sessions.values()]
      .filter(s => s.userId === userId && s.appName === appName && (!status || s.status === status))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  listAll(status?: SessionStatus): Session[] {
    return [...this.sessions.values()]
      .filter(s => !status || s.status === status)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  /** Sesi yang masih berjalan/paused untuk user+app (umumnya hanya satu). */
  active(userId: string, appName: string): Session | undefined {
    return this.list(userId, appName).find(s => s.status === 'running' || s.status === 'paused');
  }

  update(id: string, patch: Partial<Omit<Session, 'id' | 'userId' | 'appName' | 'createdAt'>>): Session | undefined {
    const s = this.sessions.get(id);
    if (!s) return undefined;
    const updated: Session = { ...s, ...patch, updatedAt: Date.now() };
    this.sessions.set(id, updated);
    this.save();
    return updated;
  }

  setStatus(id: string, status: SessionStatus): Session | undefined {
    const patch: Partial<Session> = { status };
    if (status === 'running') patch.startedAt = Date.now();
    return this.update(id, patch);
  }

  stop(id: string, reason: StopReason): Session | undefined {
    return this.update(id, { status: 'stopped', stopReason: reason, stoppedAt: Date.now() });
  }
}

// Singleton — hidup selama proses Node (sama seperti runner).
export const sessionStore = new SessionStore();
