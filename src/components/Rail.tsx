import { X } from "lucide-react";
import type { AnalysisOptions, RejectedFile } from "../lib/analysis";
import type { LegInfo } from "../lib/session";
import { cx, IconButton, Section, Switch } from "./ui";

/** Files that could not be used are listed up to this many; a run folder can hold hundreds of other .xvg, .edr and .out files. */
const SHOWN = 30;

export function Rail({
  legs,
  selected,
  onSelect,
  options,
  onOptions,
  rejected,
  ignored,
  busy,
  onClose,
}: {
  legs: LegInfo[];
  selected: string | null;
  onSelect: (id: string) => void;
  options: AnalysisOptions;
  onOptions: (options: AnalysisOptions) => void;
  rejected: RejectedFile[];
  ignored: number;
  busy: string | null;
  onClose: () => void;
}) {
  return (
    <aside className="order-last w-full shrink-0 self-start overflow-hidden rounded-2xl border border-line bg-surface shadow-soft lg:sticky lg:top-20 lg:order-first lg:w-[272px]">
      <section className="border-b border-line">
        <div className="flex items-center justify-between py-1.5 pl-4 pr-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Legs</h2>
          <IconButton label="Close all files" onClick={onClose}>
            <X className="size-4" />
          </IconButton>
        </div>
        <ul className="space-y-0.5 px-2 pb-3">
          {legs.map((leg) => (
            <li key={leg.id}>
              <button
                type="button"
                onClick={() => onSelect(leg.id)}
                aria-current={leg.id === selected}
                className={cx(
                  "w-full rounded-lg px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40",
                  leg.id === selected ? "bg-raised" : "hover:bg-raised/60",
                )}
              >
                <span className="block truncate text-[13.5px] font-medium text-ink">{leg.label}</span>
                <span className="block text-[12px] text-muted">
                  {leg.files} {leg.files === 1 ? "file" : "windows"} · {leg.rows.toLocaleString("en-US")} rows · {leg.temperature} K
                </span>
              </button>
            </li>
          ))}
        </ul>
        {busy && <p className="border-t border-line px-4 py-2 text-[12px] text-muted">{busy}</p>}
      </section>
      <Section title="Samples">
        <Switch checked={options.thin} onChange={(thin) => onOptions({ ...options, thin })} label="Thin correlated samples" />
        {options.thin && <Switch checked={options.removeBurnin} onChange={(removeBurnin) => onOptions({ ...options, removeBurnin })} label="Drop the start before equilibration" />}
        <p className="text-[12px] leading-relaxed text-muted">
          {options.thin
            ? "Rows closer in time than the statistical inefficiency g carry the same information. One row per g is kept, the way alchemlyb thins dH/dλ and the potentials."
            : "Every row is used. Standard errors are too small when neighbouring rows are correlated."}
        </p>
      </Section>
      {(rejected.length > 0 || ignored > 0) && (
        <Section title={`Not used (${rejected.length + ignored})`} defaultOpen={false}>
          <ul className="space-y-2">
            {rejected.slice(0, SHOWN).map((file) => (
              <li key={file.path} className="text-[12px] leading-snug">
                <span className="block break-all font-medium text-ink">{file.path}</span>
                <span className="text-muted">{file.reason}</span>
              </li>
            ))}
          </ul>
          {rejected.length > SHOWN && <p className="text-[12px] text-muted">and {rejected.length - SHOWN} more files that are not of a free-energy run.</p>}
          {ignored > 0 && (
            <p className="text-[12px] leading-snug text-muted">
              {ignored.toLocaleString("en-US")} other {ignored === 1 ? "file was" : "files were"} left out: of another kind, or an energy file without free-energy data.
            </p>
          )}
        </Section>
      )}
    </aside>
  );
}
