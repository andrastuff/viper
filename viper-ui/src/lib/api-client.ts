// ============================================================
// API Client - HTTP Communication
// ============================================================
// Handles all API requests to the VIPER backend using axios
// ============================================================

import axios, { type AxiosInstance, type AxiosError } from 'axios';
import { config } from './config';
import { getSessionUserId } from './session';

export interface ChatPayload {
  user_id: string;
  app_name: string;
  text: string;
  chat_history?: Array<{ role: string; content: string }>;
  language?: string;
  attributes?: Record<string, unknown>;
}

export interface ChatResponse {
  success?: boolean;
  response?: string;
  intent: string;
  confidence?: number;
  score: number;
  naturalResponse: string;
  metadata?: Record<string, unknown>;
  apiResult?: unknown;
}

class ApiClient {
  private client: AxiosInstance;

  constructor() {
    const base = config.apiUrl.replace(/\/api\/intent$/, '');
    this.client = axios.create({
      baseURL: base,
      timeout: config.timeout,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  async sendChatMessage(
    message: string,
    chatHistory: Array<{ role: string; content: string }> = [],
    attributes?: Record<string, unknown>
  ): Promise<ChatResponse> {
    const payload: ChatPayload = {
      user_id: this.getUserId(),
      app_name: config.appName,
      text: message,
      chat_history: chatHistory,
      language: 'id',
      ...(attributes ? { attributes } : {}),
    };

    const response = await this.client.post('/api/intent', payload);
    return response.data as ChatResponse;
  }

  async healthCheck(): Promise<boolean> {
    try {
      const response = await this.client.get('/api/health');
      return (response.data as any)?.success ?? false;
    } catch {
      return false;
    }
  }

  async sendWithRetry<T>(
    requestFn: () => Promise<T>,
    retries = config.maxReconnectAttempts
  ): Promise<T> {
    let lastError: Error | undefined;
    for (let i = 0; i <= retries; i++) {
      try {
        return await requestFn();
      } catch (error) {
        lastError = error as Error;
        if (i < retries) await this.delay(config.reconnectInterval * (i + 1));
      }
    }
    throw lastError!;
  }

  setBaseUrl(url: string) {
    const base = url.replace(/\/api\/intent$/, '');
    this.client.defaults.baseURL = base;
  }

  private getUserId(): string {
    return getSessionUserId();
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export const apiClient = new ApiClient();
export default apiClient;
