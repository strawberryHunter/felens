import { FolderOpen, Upload } from "lucide-react";
import { Button, cx } from "./ui";

export function Landing({ onFiles, onFolder, onSample, busy, error, dragging }: { onFiles: () => void; onFolder: () => void; onSample: () => void; busy: string | null; error: string | null; dragging: boolean }) {
  return (
    <main className="relative mx-auto max-w-3xl px-4 pb-24 pt-16 sm:pt-24">
      <div className="dots pointer-events-none absolute inset-x-0 top-0 -z-10 h-80 [mask-image:linear-gradient(to_bottom,black,transparent)]" />
      <div className="animate-fade-up text-center">
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-muted">GROMACS · AMBER · TI · BAR · MBAR</p>
        <h1 className="mx-auto mt-4 max-w-2xl text-balance text-4xl font-semibold tracking-tight text-ink sm:text-5xl">
          ΔG from your λ windows, <br className="hidden sm:block" />
          <span className="text-gradient">in the browser</span>
        </h1>
        <p className="mx-auto mt-5 max-w-xl text-pretty text-[16px] leading-relaxed text-muted">
          Drop the output files of a free-energy run: GROMACS dhdl.xvg or .edr, or AMBER output. FELens sorts them into legs, thins correlated samples and gives ΔG by three estimators, with the overlap between states and the convergence next to the numbers.
        </p>
      </div>

      <div
        className={cx(
          "animate-fade-up mt-10 rounded-3xl border-2 border-dashed bg-surface px-6 py-12 text-center shadow-soft transition-colors [animation-delay:80ms]",
          dragging ? "border-accent bg-accent/5" : "border-line",
        )}
      >
        <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-raised text-accent">
          <Upload className="size-5" />
        </div>
        <p className="mt-4 text-[17px] font-semibold tracking-tight text-ink">{busy ?? "Drop the files or a run folder"}</p>
        <p className="mt-1 text-[13.5px] text-muted">dhdl.xvg · ener.edr · AMBER .out / .mdout · also .gz · legs are told apart by their states and folders</p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          <Button variant="primary" icon={<Upload className="size-4" />} onClick={onFiles} disabled={busy !== null}>
            Choose files
          </Button>
          <Button icon={<FolderOpen className="size-4" />} onClick={onFolder} disabled={busy !== null}>
            Choose folder
          </Button>
        </div>
        <p className="mt-5 text-[13.5px] text-muted">
          Nothing at hand?{" "}
          <button type="button" onClick={onSample} disabled={busy !== null} className="font-medium text-accent underline-offset-4 hover:underline disabled:opacity-50">
            Open the benzene sample
          </button>{" "}
          (21 windows, public data)
        </p>
        {error && (
          <p role="alert" className="mx-auto mt-5 max-w-lg rounded-xl bg-warn/10 px-4 py-2.5 text-left text-[13px] leading-relaxed text-ink">
            {error}
          </p>
        )}
      </div>

      <dl className="animate-fade-up mt-10 grid gap-x-8 gap-y-5 text-[13.5px] leading-relaxed [animation-delay:160ms] sm:grid-cols-3">
        <div>
          <dt className="font-semibold text-ink">Same numbers as alchemlyb</dt>
          <dd className="mt-1 text-muted">Compared with alchemlyb 2.5 and pymbar 4 on 247 GROMACS and 109 AMBER public files: every ΔG agrees within 1e-8 kT. The .edr reader is checked against gmx energy.</dd>
        </div>
        <div>
          <dt className="font-semibold text-ink">Your files stay here</dt>
          <dd className="mt-1 text-muted">Everything is read and computed by this browser tab. Nothing is sent anywhere.</dd>
        </div>
        <div>
          <dt className="font-semibold text-ink">More than one number</dt>
          <dd className="mt-1 text-muted">Poor overlap, missing states and slow convergence are shown and named, not hidden behind the total.</dd>
        </div>
      </dl>
    </main>
  );
}
