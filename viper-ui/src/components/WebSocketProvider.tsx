'use client';
// ============================================================
// WebSocketProvider — connect sekali di root, tetap hidup di semua route
// ============================================================

import { useEffect, useRef } from 'react';
import { wsClient, type WSMessage, type ConnectionStatus } from '@/lib/ws-client';
import { useConnectionStore } from '@/store/useConnectionStore';
import { useChatStore } from '@/store/useChatStore';
import { useGodModeStore } from '@/store/useGodModeStore';
import { messageHandler } from '@/lib/message-handler';
import { storageManager } from '@/lib/storage';
import { playMessageNotification, playGodModeBeep, playExitModeBeep } from '@/lib/sound';

export function WebSocketProvider({ children }: { children: React.ReactNode }) {
  const setStatus = useConnectionStore((s) => s.setStatus);
  const setError = useConnectionStore((s) => s.setError);

  // Ref untuk store actions (hindari stale closure)
  const addMessageRef = useRef(useChatStore.getState().addMessage);
  const setLoadingRef = useRef(useChatStore.getState().setLoading);
  const setErrorRef = useRef(useChatStore.getState().setError);

  useEffect(() => {
    // Update refs biar selalu latest tanpa re-register handlers
    const unsubChat = useChatStore.subscribe((s) => {
      addMessageRef.current = s.addMessage;
      setLoadingRef.current = s.setLoading;
      setErrorRef.current = s.setError;
    });

    // ── Streaming helpers ─────────────────────────────────────
    const streamId = (rid: string) => `stream_${rid}`;
    const getStreamingMsg = (rid?: string) =>
      rid ? useChatStore.getState().messages.find((m) => m.id === streamId(rid)) : undefined;

    // Reveal throttle: token LLM bisa datang berdentum/sangat cepat. Tampilkan bertahap dengan
    // laju terkendali agar terasa seperti mengetik. Self-pacing: makin tertinggal makin cepat
    // (teks panjang tak menyeret), tapi tetap halus untuk teks pendek.
    const REVEAL_TICK_MS = 25;
    const revealStates = new Map<string, { target: string; shown: number; timer: ReturnType<typeof setInterval> | null }>();

    const stopReveal = (rid: string) => {
      const st = revealStates.get(rid);
      if (st?.timer) clearInterval(st.timer);
      revealStates.delete(rid);
    };
    const getRevealTarget = (rid: string) => revealStates.get(rid)?.target || '';

    const pushReveal = (rid: string, delta: string) => {
      let st = revealStates.get(rid);
      if (!st) { st = { target: '', shown: 0, timer: null }; revealStates.set(rid, st); }
      st.target += delta;
      if (st.timer) return;
      st.timer = setInterval(() => {
        const s = revealStates.get(rid);
        if (!s) return;
        const existing = getStreamingMsg(rid);
        if (!existing) { stopReveal(rid); return; }
        if (s.shown >= s.target.length) { if (s.timer) clearInterval(s.timer); s.timer = null; return; }
        const remaining = s.target.length - s.shown;
        const step = Math.max(2, Math.floor(remaining / 40)); // makin tertinggal makin cepat
        s.shown = Math.min(s.target.length, s.shown + step);
        useChatStore.getState().upsertMessage({
          ...existing,
          text: s.target.slice(0, s.shown),
          metadata: { ...existing.metadata, streamStatus: undefined },
        });
        if (s.shown >= s.target.length) {
          storageManager.saveMessages(useChatStore.getState().messages);
        }
      }, REVEAL_TICK_MS);
    };

    const applyGodModeFromIntent = (intentRaw?: string) => {
      const intent = intentRaw || '';
      if (intent.includes('automation_manager') || intent.includes('user_profile_mode') || intent.includes('trading_manager')) {
        const mode = intent.includes('automation_manager')
          ? 'automation_manager'
          : intent.includes('trading_manager')
            ? 'trading_manager'
            : 'user_profile';
        const previousMode = useGodModeStore.getState().active;
        useGodModeStore.getState().setMode(mode);
        if (previousMode !== mode) playGodModeBeep();
      }
      if (intent.includes('exit') || intent.includes('cancel')) {
        useGodModeStore.getState().exit();
        playExitModeBeep();
      }
    };

    wsClient.onMessage((message: WSMessage) => {
      // ── Streaming events (opt-in) ────────────────────────────
      // stream_started → buat/segarkan pending bubble (key = requestId).
      if (message.type === 'stream_started' && message.requestId) {
        setLoadingRef.current(false); // progress ditampilkan di bubble, bukan TypingIndicator global
        useChatStore.getState().upsertMessage({
          id: streamId(message.requestId),
          type: 'ai',
          text: '',
          timestamp: Date.now(),
          status: 'streaming',
          requestId: message.requestId,
          metadata: { streamStatus: 'Memproses…' },
        });
        return;
      }

      // status → progress text kecil di pending bubble.
      if (message.type === 'status' && message.requestId) {
        const existing = getStreamingMsg(message.requestId);
        if (!existing) return;
        useChatStore.getState().upsertMessage({
          ...existing,
          metadata: { ...existing.metadata, streamStatus: message.text || (existing.metadata as any)?.streamStatus },
        });
        return;
      }

      // reasoning → "thinking" trace VIPER (understanding + planner) ditampilkan SEBELUM jawaban.
      // Diakumulasi ke metadata.reasoning (array) pada pending bubble; UI merendernya sbg panel thinking.
      if (message.type === 'reasoning' && message.requestId) {
        const existing = getStreamingMsg(message.requestId);
        if (!existing) return;
        const prev = ((existing.metadata as any)?.reasoning as Array<{ stage?: string; text: string }>) || [];
        const text = String(message.text || '').trim();
        if (!text) return;
        useChatStore.getState().upsertMessage({
          ...existing,
          metadata: { ...existing.metadata, reasoning: [...prev, { stage: message.stage, text }] },
        });
        return;
      }

      // token (Phase 6) → reveal bertahap (throttle) ke pending bubble.
      if (message.type === 'token' && message.requestId) {
        if (!getStreamingMsg(message.requestId)) return;
        pushReveal(message.requestId, message.text || '');
        return;
      }

      // contract (Phase 4) → update clarificationOptions/footer structured.
      if (message.type === 'contract' && message.requestId) {
        const existing = getStreamingMsg(message.requestId);
        if (!existing) return;
        const clarificationOptions = (message as any).clarificationOptions;
        const confirmationFooter = (message as any).confirmationFooter;
        const actionFooter = (message as any).actionFooter;
        const slotFillingFooter = (message as any).slotFillingFooter;
        const partialSuccess = (message as any).partialSuccess;
        const completedTasks = (message as any).completedTasks;
        const pendingTasks = (message as any).pendingTasks;
        useChatStore.getState().upsertMessage({
          ...existing,
          metadata: {
            ...existing.metadata,
            ...(clarificationOptions ? { clarificationOptions } : {}),
            ...(confirmationFooter ? { confirmationFooter } : {}),
            ...(actionFooter ? { actionFooter } : {}),
            ...(slotFillingFooter ? { slotFillingFooter } : {}),
            ...(partialSuccess ? { partialSuccess } : {}),
            ...(completedTasks ? { completedTasks } : {}),
            ...(pendingTasks ? { pendingTasks } : {}),
          },
        });
        return;
      }

      // final → finalisasi pending bubble dengan response authoritative (id sama → replace in-place).
      if (message.type === 'final' && message.requestId) {
        setLoadingRef.current(false);
        const existing = getStreamingMsg(message.requestId);
        const resp = (message.response || {}) as any;
        const finalText = String(resp.response ?? '');
        const revealTarget = getRevealTarget(message.requestId);
        const finalized = messageHandler.createAiMessage(finalText, {
          intent: resp.intent,
          confidence: resp.confidence,
          clarificationOptions: resp.metadata?.clarificationOptions,
          confirmationFooter: resp.metadata?.confirmationFooter,
          actionFooter: resp.metadata?.actionFooter,
          slotFillingFooter: resp.metadata?.slotFillingFooter,
          partialSuccess: resp.metadata?.partialSuccess,
          completedTasks: resp.metadata?.completedTasks,
          pendingTasks: resp.metadata?.pendingTasks,
        });
        if (existing && revealTarget && revealTarget === finalText) {
          useChatStore.getState().upsertMessage({
            ...existing,
            metadata: { ...existing.metadata, ...finalized.metadata, streamStatus: undefined },
            requestId: message.requestId,
            status: 'received',
          });
          playMessageNotification();
          applyGodModeFromIntent(resp.intent);
          return;
        }
        stopReveal(message.requestId); // hentikan typewriter; final = teks authoritative penuh
        useChatStore.getState().upsertMessage({
          ...finalized,
          // Pertahankan jejak thinking (metadata.reasoning) agar tetap bisa dilihat/dilipat pasca-jawaban.
          metadata: { ...finalized.metadata, reasoning: (existing?.metadata as any)?.reasoning },
          id: existing?.id ?? finalized.id,
          requestId: message.requestId,
          status: 'received',
        });
        playMessageNotification();
        applyGodModeFromIntent(resp.intent);
        storageManager.saveMessages(useChatStore.getState().messages);
        return;
      }

      // error streaming (ber-requestId) → tandai pending bubble sebagai error.
      if (message.type === 'error' && message.requestId) {
        setLoadingRef.current(false);
        stopReveal(message.requestId);
        const existing = getStreamingMsg(message.requestId);
        const text = (message as any).text || 'Maaf, terjadi kendala. Coba lagi, ya.';
        if (existing) {
          useChatStore.getState().upsertMessage({
            ...existing,
            type: 'error',
            status: 'error',
            text,
            metadata: { ...existing.metadata, streamStatus: undefined },
          });
        } else {
          addMessageRef.current(messageHandler.createErrorMessage(text));
        }
        storageManager.saveMessages(useChatStore.getState().messages);
        return;
      }

      // status/tool_* tanpa requestId atau yang tak relevan → abaikan diam-diam.
      if (message.type === 'status' || message.type === 'tool_started' || message.type === 'tool_finished' || message.type === 'token' || message.type === 'contract') {
        return;
      }

      // AI Response (legacy / non-stream)
      if (message.type === 'response' && message.response) {
        // Dedup streaming: bila ada bubble streaming untuk requestId ini, `final` yang menangani.
        if (message.requestId && getStreamingMsg(message.requestId)) {
          setLoadingRef.current(false);
          return;
        }
        setLoadingRef.current(false);
        const aiMsg = messageHandler.createAiMessage(String(message.response), {
          intent: message.intent,
          confidence: (message.payload as any)?.confidence ?? message.confidence,
          clarificationOptions:
            (message.metadata as any)?.clarificationOptions ??
            (message.payload as any)?.metadata?.clarificationOptions,
          confirmationFooter:
            (message.metadata as any)?.confirmationFooter ??
            (message.payload as any)?.metadata?.confirmationFooter,
          actionFooter:
            (message.metadata as any)?.actionFooter ??
            (message.payload as any)?.metadata?.actionFooter,
          slotFillingFooter:
            (message.metadata as any)?.slotFillingFooter ??
            (message.payload as any)?.metadata?.slotFillingFooter,
          partialSuccess:
            (message.metadata as any)?.partialSuccess ??
            (message.payload as any)?.metadata?.partialSuccess,
          completedTasks:
            (message.metadata as any)?.completedTasks ??
            (message.payload as any)?.metadata?.completedTasks,
          pendingTasks:
            (message.metadata as any)?.pendingTasks ??
            (message.payload as any)?.metadata?.pendingTasks,
        });
        addMessageRef.current(aiMsg);
        playMessageNotification();

        applyGodModeFromIntent(message.intent);

        const messages = useChatStore.getState().messages;
        storageManager.saveMessages(messages);
        return;
      }

      // God mode enter/exit broadcast
      if (message.type === 'notification' && ((message as any).event === 'mode_change' || (message as any).eventType === 'mode_change')) {
        const mode = (message as any).mode;
        const modeName = ((message as any).godModeName || (message as any).modeName || (message as any).payload?.godModeName || (message as any).payload?.modeName) as string | undefined;
        const expiresAt = Number((message as any).expiresAt || (message as any).payload?.expiresAt) || null;
        if (mode === 'god-mode' && modeName) {
          const previousMode = useGodModeStore.getState().active;
          useGodModeStore.getState().setMode(modeName, expiresAt);
          if (previousMode !== modeName) playGodModeBeep();
        } else if (mode === 'chat-mode') {
          useGodModeStore.getState().exit();
          playExitModeBeep();
        }
        return;
      }

      // Notifikasi (trading manager, etc.)
      if (message.type === 'notification' && message.text) {
        const aiMsg = messageHandler.createAiMessage(message.text, {
          intent: message.source || 'notification',
          confidence: 1,
          eventType: message.eventType,
          sessionId: message.sessionId,
          data: message.payload || (message as any).data,
        });
        addMessageRef.current(aiMsg);
        playMessageNotification();
        const messages = useChatStore.getState().messages;
        storageManager.saveMessages(messages);
        return;
      }

      if (message.type === 'god_mode_enter') {
        const mode = (message.payload?.mode as string) || 'automation_manager';
        const previousMode = useGodModeStore.getState().active;
        const expiresAt = Number((message.payload as any)?.expiresAt) || null;
        useGodModeStore.getState().setMode(mode, expiresAt);
        if (previousMode !== mode) playGodModeBeep();
        return;
      }

      if (message.type === 'god_mode_exit') {
        useGodModeStore.getState().exit();
        playExitModeBeep();
        return;
      }

      // Error
      if (message.type === 'error') {
        setLoadingRef.current(false);
        const errorText = (message as any).message || (message as any).error || 'WebSocket error';
        setErrorRef.current(errorText);
        const errorMsg = messageHandler.createErrorMessage(errorText);
        addMessageRef.current(errorMsg);
        const messages = useChatStore.getState().messages;
        storageManager.saveMessages(messages);
      }
    });

    wsClient.onStatusChange((status: ConnectionStatus) => {
      setStatus(status);
      if (status === 'connected') setError('' as any);
      if (status === 'disconnected') setLoadingRef.current(false);
    });

    wsClient.onError(() => {
      useConnectionStore.getState().setError('Connection error');
    });

    // Connect on mount — TIDAK disconnect on unmount (tetap hidup di semua route)
    wsClient.connect();

    return () => {
      unsubChat();
      // Bersihkan semua timer typewriter yang masih jalan.
      revealStates.forEach((st) => { if (st.timer) clearInterval(st.timer); });
      revealStates.clear();
      // NOTE: jangan disconnect di sini — koneksi harus persist antar route
    };
  }, [setStatus]);

  return <>{children}</>;
}
