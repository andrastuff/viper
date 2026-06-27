'use client';

import { useMemo } from 'react';
import { useChat } from '@/hooks/useChat';
import { ChatWindow } from './ChatWindow';
import { MessageInput } from './MessageInput';
import { GodModeIndicator } from './GodModeIndicator';
import { Sidebar } from '../layouts/Sidebar';
import { Header } from '../layouts/Header';
import { RightSidebar } from '../layouts/RightSidebar';

const suggestedPrompts = [
  'Apa yang bisa kamu lakukan?',
  'Apa yang saya tanyakan hari ini?',
  'Ingatkan saya meeting 30 menit lagi?',
  'Bagaimana cuaca hari ini?',
  'Sekarang jam berapa?',
];

export function ChatLayout() {
  const { isLoading, sendMessage, clearChat, messages } = useChat();

  const threadLabel = useMemo(() => {
    const lastUser = [...messages].reverse().find((message) => message.type === 'user');
    return lastUser?.text ? lastUser.text.slice(0, 44) : 'New conversation';
  }, [messages]);

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-[#f6f7f8] text-zinc-950">
      <Sidebar onClearChat={clearChat} />
      
      <main className="flex min-w-0 flex-1 flex-col">
        <Header threadLabel={threadLabel} />
        <GodModeIndicator />
        
        <section className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col bg-white">
            <ChatWindow suggestedPrompts={suggestedPrompts} onPromptClick={sendMessage} onSend={sendMessage} />
            <MessageInput onSend={sendMessage} isLoading={isLoading} />
          </div>
          
          <RightSidebar suggestedPrompts={suggestedPrompts} onPromptClick={sendMessage} />
        </section>
      </main>
    </div>
  );
}