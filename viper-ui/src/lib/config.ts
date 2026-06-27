export const config = {
  apiUrl: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000/api/intent',
  wsUrl: process.env.NEXT_PUBLIC_WS_URL || 'ws://localhost:3000/api/v1/chat-ws',
  appName: process.env.NEXT_PUBLIC_APP_NAME || 'default',
  chatTitle: process.env.NEXT_PUBLIC_CHAT_TITLE || 'VIPER AI Assistant',
  defaultUserId: process.env.NEXT_PUBLIC_DEFAULT_USER_ID || '',
  maxMessages: 100,
  typingTimeout: 2000,
  reconnectInterval: 3000,
  maxReconnectAttempts: 5,
  timeout: 30000,
  timeoutMessage: 'Request timeout. Please try again.',
  loadingMessage: 'VIPER sedang berpikir...',
};
