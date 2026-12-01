"use client";

import { Toast } from "@heroui/react";
import { Suspense, type ReactNode } from "react";
import { SWRConfig } from "swr";
import { fetcher } from "@/lib/api";
import { Sidebar } from "@/components/shell/Sidebar";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <SWRConfig value={{ fetcher, revalidateOnFocus: false }}>
      <div className="flex h-dvh overflow-hidden">
        <Suspense fallback={<aside className="w-64 shrink-0 border-r border-separator" />}>
          <Sidebar />
        </Suspense>
        <main className="relative min-w-0 flex-1">{children}</main>
      </div>
      <Toast.Provider placement="bottom end" />
    </SWRConfig>
  );
}
