// ============================================================
// WebSocket Client - Real-time Communication
// ============================================================
// Handles WebSocket connection with automatic reconnection
// and HTTP fallback
// ============================================================

import { config } from './config';
import { getSessionUserId } from './session';

export type WSMessageType =
  | 'connected'
  | 'disconnected'
  | 'session_init'
  | 'chat'
  | 'response'
  | 'notification'
  | 'typing'
  | 'ping'
  | 'pong'
  | 'error'
  | 'reconnect'
  | 'god_mode_enter'
  | 'god_mode_exit'
  // Streaming events (opt-in)
  | 'stream_started'
  | 'status'
  | 'reasoning'
  | 'tool_started'
  | 'tool_finished'
  | 'token'
  | 'contract'
  | 'final';

export type ConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting';

export interface WSMessage {
  type: WSMessageType;
  payload?: Record<string, unknown>;
  success?: boolean;
  intent?: string;
  confidence?: number;
  response?: unknown;
  text?: string;
  source?: string;
  eventType?: string;
  sessionId?: string;
  error?: string;
  message?: string;
  timestamp?: number;
  metadata?: Record<string, unknown>;
  // Streaming
  requestId?: string;
  stage?: string;
  ok?: boolean;
  tool?: string;
  recoverable?: boolean;
}

export interface WSCallbacks {
  onOpen?: () => void;
  onClose?: (event: CloseEvent) => void;
  onMessage?: (message: WSMessage) => void;
  onError?: (error: Event) => void;
  onStatusChange?: (newStatus: ConnectionStatus, oldStatus: ConnectionStatus) => void;
}

class WSClient {
  private ws: WebSocket | null = null;
  private status: ConnectionStatus = 'disconnected';
  private reconnectAttempts = 0;
  private messageQueue: WSMessage[] = [];
  private callbacks: WSCallbacks = {};
  private lastPingTime = 0;
  private pingInterval: ReturnType<typeof setInterval> | null = null;
  private _intentionalClose = false;

  constructor(private wsUrl: string = config.wsUrl) {}

  connect() {
    if (this.status === 'connected' || this.status === 'connecting') return;
    this._intentionalClose = false;

    console.log('[WSClient] Connecting to:', this.wsUrl);
    this.setStatus('connecting');

    try {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => this.handleOpen();
      this.ws.onclose = (event) => this.handleClose(event);
      this.ws.onerror = (error) => this.handleError(error);
      this.ws.onmessage = (event) => this.handleMessage(event);
    } catch (error) {
      this.handleConnectionFailed();
    }
  }

  disconnect() {
    this._intentionalClose = true;
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }

    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }

    this.setStatus('disconnected');
    this.reconnectAttempts = 0;
  }

  send(message: WSMessage): boolean {
    if (this.status !== 'connected' || !this.ws) {
      this.messageQueue.push(message);
      return false;
    }

    try {
      this.ws.send(JSON.stringify(message));
      return true;
    } catch {
      this.messageQueue.push(message);
      return false;
    }
  }

  sendChatMessage(
    message: string,
    chatHistory: Array<{ role: string; content: string }> = [],
    opts?: { attributes?: Record<string, unknown>; stream?: boolean; requestId?: string }
  ): boolean {
    return this.send({
      type: 'chat',
      payload: {
        user_id: this.getUserId(),
        app_name: config.appName,
        text: message,
        chat_history: chatHistory,
        language: 'id',
        ...(opts?.attributes ? { attributes: opts.attributes } : {}),
        ...(opts?.stream ? { stream: true } : {}),
        ...(opts?.requestId ? { requestId: opts.requestId } : {}),
      },
      timestamp: Date.now(),
    });
  }

  sendTypingIndicator(isTyping = true): boolean {
    return this.send({
      type: 'typing',
      payload: { isTyping },
      timestamp: Date.now(),
    });
  }

  sendPing(): boolean {
    this.lastPingTime = Date.now();
    return this.send({ type: 'ping', timestamp: Date.now() });
  }

  sendPong(): boolean {
    return this.send({ type: 'pong', timestamp: Date.now() });
  }

  sendSessionInit(): boolean {
    return this.send({
      type: 'session_init',
      payload: {
        user_id: this.getUserId(),
        app_name: config.appName,
      },
      timestamp: Date.now(),
    });
  }

  onOpen(cb: () => void) { this.callbacks.onOpen = cb; }
  onClose(cb: (event: CloseEvent) => void) { this.callbacks.onClose = cb; }
  onMessage(cb: (message: WSMessage) => void) { this.callbacks.onMessage = cb; }
  onError(cb: (error: Event) => void) { this.callbacks.onError = cb; }
  onStatusChange(cb: (newStatus: ConnectionStatus, oldStatus: ConnectionStatus) => void) {
    this.callbacks.onStatusChange = cb;
  }

  getStatus(): ConnectionStatus { return this.status; }
  isConnected(): boolean { return this.status === 'connected'; }

  private handleOpen() {
    console.log('[WSClient] Connected');
    this.setStatus('connected');
    this.reconnectAttempts = 0;
    this.startPingInterval();
    this.sendSessionInit();
    this.deliverQueuedMessages();
    this.callbacks.onOpen?.();
  }

  private handleClose(event: CloseEvent) {
    this.setStatus('disconnected');
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }

    // Reconnect selalu kecuali intentional disconnect
    if (this._intentionalClose) {
      this._intentionalClose = false;
      this.reconnectAttempts = 0;
    } else {
      this.scheduleReconnect();
    }

    this.callbacks.onClose?.(event);
  }

  private handleError(error: Event) {
    this.callbacks.onError?.(error);
  }

  private handleMessage(event: MessageEvent) {
    try {
      const message = JSON.parse(event.data) as WSMessage;

      if (message.type === 'ping') {
        this.sendPong();
        return;
      }
      if (message.type === 'pong') return;

      this.callbacks.onMessage?.(message);
    } catch (error) {
      console.error('[WSClient] Error parsing message:', error);
    }
  }

  private handleConnectionFailed() {
    this.setStatus('disconnected');
    console.log('[WSClient] WebSocket failed, HTTP fallback available');
  }

  private scheduleReconnect() {
    this.reconnectAttempts++;
    const rawDelay = config.reconnectInterval * Math.pow(2, Math.min(this.reconnectAttempts - 1, 4));
    const delay = Math.min(rawDelay, 30_000); // cap 30 detik

    console.log(`[WSClient] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);
    this.setStatus('reconnecting');

    setTimeout(() => {
      if (this.status === 'disconnected' || this.status === 'reconnecting') this.connect();
    }, delay);
  }

  private startPingInterval() {
    if (this.pingInterval) return;
    this.pingInterval = setInterval(() => {
      if (this.status === 'connected') this.sendPing();
    }, 30000);
  }

  private deliverQueuedMessages() {
    if (this.messageQueue.length === 0) return;

    const sendNext = () => {
      if (this.messageQueue.length === 0 || this.status !== 'connected') return;
      const message = this.messageQueue.shift();
      if (message && this.send(message)) {
        setTimeout(sendNext, 100);
      }
    };
    sendNext();
  }

  private setStatus(status: ConnectionStatus) {
    const old = this.status;
    this.status = status;
    console.log(`[WSClient] Status: ${old} → ${status}`);
    this.callbacks.onStatusChange?.(status, old);
  }

  private getUserId(): string {
    return getSessionUserId();
  }
}

export const wsClient = new WSClient();
export default wsClient;
