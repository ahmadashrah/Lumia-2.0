import type { ReactNode } from "react";

export function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-navy-900 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-xl bg-white/10 text-xl font-bold text-white ring-1 ring-white/20">L</div>
          <p className="text-sm font-semibold tracking-[0.3em] text-white">LUMIA</p>
          <p className="text-xs text-slate-400">Ashrah Painting Ltd.</p>
        </div>
        <div className="rounded-2xl bg-white p-6 shadow-2xl dark:bg-navy-800">
          <h1 className="text-lg font-semibold text-navy-900 dark:text-white">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
          <div className="mt-5">{children}</div>
        </div>
        <p className="mt-6 text-center text-xs text-slate-500">Authorized personnel only. All activity is recorded.</p>
      </div>
    </main>
  );
}
