"use client";

import { createContext, useContext } from "react";

type AppContextType = {
  user: any;
  company: any;
};

const AppContext = createContext<AppContextType | null>(null);

export function AppProvider({
  user,
  company,
  children,
}: {
  user: any;
  company: any;
  children: React.ReactNode;
}) {
  return (
    <AppContext.Provider value={{ user, company }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error("useApp must be used inside AppProvider");
  }
  return ctx;
}
