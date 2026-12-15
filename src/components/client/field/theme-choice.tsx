"use client";

import { Moon, Sun } from "lucide-react";
import { useState } from "react";

function persistTheme(next: "light" | "dark") {
  document.documentElement.classList.toggle("dark", next === "dark");
  document.cookie = `lumia_theme=${next}; path=/; max-age=31536000; samesite=lax`;
}

/** Large light/dark choice for the employee portal (same cookie as the office theme toggle). */
export function ThemeChoice({ initial, labels }: { initial: "light" | "dark"; labels: { light: string; dark: string } }) {
  const [theme, setTheme] = useState(initial);
  function choose(next: "light" | "dark") {
    setTheme(next);
    persistTheme(next);
  }
  return (
    <div className="grid grid-cols-2 gap-3">
      {(["light", "dark"] as const).map((k) => (
        <button key={k} type="button" onClick={() => choose(k)} aria-pressed={theme === k} className={`flex min-h-14 items-center justify-center gap-2 rounded-xl text-lg font-semibold ${theme === k ? "bg-ops text-white" : "bg-white ring-1 ring-slate-300 dark:bg-navy-800 dark:ring-navy-700"}`}>
          {k === "light" ? <Sun size={20} aria-hidden /> : <Moon size={20} aria-hidden />} {labels[k]}
        </button>
      ))}
    </div>
  );
}
