import { FolderOpen, Lock, Monitor, Moon, Sun, Upload } from "lucide-react";
import type { ThemeMode } from "../theme";
import { Button, IconButton } from "./ui";

const NEXT: Record<ThemeMode, ThemeMode> = { system: "light", light: "dark", dark: "system" };

export function Logo() {
  return (
    <span className="grid size-8 place-items-center rounded-[10px] bg-gradient-to-br from-accent to-accent2 shadow-sm shadow-accent/30">
      <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="white" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
        <path d="M7 5c2.4 0 3.2 1.200 4.400 4.400L16 19M11.400 9.400 6.500 19" />
      </svg>
    </span>
  );
}

export function TopBar({ theme, onTheme, onFiles, onFolder, onHome }: { theme: ThemeMode; onTheme: (mode: ThemeMode) => void; onFiles: () => void; onFolder: () => void; onHome: () => void }) {
  const ThemeIcon = theme === "system" ? Monitor : theme === "light" ? Sun : Moon;
  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-bg/75 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-[1500px] items-center gap-3 px-4">
        <button type="button" onClick={onHome} className="flex items-center gap-2.5" aria-label="FELens start page">
          <Logo />
          <span className="text-[15px] font-semibold tracking-tight text-ink">FELens</span>
          <span title={`Version ${__APP_VERSION__}`} className="whitespace-nowrap rounded-full border border-line px-1.5 py-px text-[10px] font-semibold uppercase tracking-wider text-muted">
            v{__APP_VERSION__.split(".").slice(0, 2).join(".")}
          </span>
        </button>
        <div className="flex-1" />
        <span className="hidden items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[12px] text-muted md:inline-flex" title="Files are read by your browser. Nothing is uploaded.">
          <Lock className="size-3" /> Runs locally · nothing uploaded
        </span>
        <IconButton label={`Theme: ${theme}`} onClick={() => onTheme(NEXT[theme])}>
          <ThemeIcon className="size-4" />
        </IconButton>
        <Button size="sm" icon={<FolderOpen className="size-3.5" />} onClick={onFolder} aria-label="Open a folder">
          <span className="hidden sm:inline">Open folder</span>
        </Button>
        <Button variant="primary" size="sm" icon={<Upload className="size-3.5" />} onClick={onFiles} aria-label="Open files">
          <span className="hidden sm:inline">Open files</span>
        </Button>
      </div>
    </header>
  );
}
