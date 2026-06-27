"use client";

import { Sidebar } from "@/components/layouts/Sidebar";
import { Header } from "@/components/layouts/Header";
import { GodModeIndicator } from "@/components/chat/GodModeIndicator";
import ToolCreatePage from "@/components/dashboard/pages/capabilities/resources/ToolCreatePage";

export default function Page() {
  return (
    <div className="flex h-[100dvh] overflow-hidden bg-[#f6f7f8] text-zinc-950">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <Header />
        <GodModeIndicator />
        <section className="mt-6 px-4 pb-10">
          <ToolCreatePage />
        </section>
      </main>
    </div>
  );
}
