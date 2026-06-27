"use client";

import { Sidebar } from "../../../layouts/Sidebar";
import { Header } from "../../../layouts/Header";
import { GodModeIndicator } from "../../../chat/GodModeIndicator";
import ResourcesPage from "./resources/index.page";

export function ResourcesLayout() {
  return (
    <div className="flex h-[100dvh] overflow-hidden bg-[#f6f7f8] text-zinc-950">
      <Sidebar />

      <main className="flex min-w-0 flex-1 flex-col">
        <Header />
        <GodModeIndicator />

        <section className="mt-6 px-4 pb-10">
          <ResourcesPage />
        </section>
      </main>
    </div>
  );
}