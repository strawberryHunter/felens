import { TriangleAlert } from "lucide-react";
import { useMemo } from "react";
import { formatLambda, type LegAnalysis } from "../lib/analysis";
import type { EnergyUnit } from "../lib/constants";
import type { ConvergencePoint, EstimatorName } from "../lib/convergence";
import { convergenceRows, convergenceTable, dhdlPoints, dhdlTable, ESTIMATORS, overlapCells, overlapTable, stepPoints, stepTable } from "../lib/figureData";
import { decimalsFor, formatNumber, inUnit } from "../lib/format";
import type { ChartTheme } from "../theme";
import { FigureCard, type FigureBuilder } from "./FigureCard";
import { convergencePlot, dhdlPlot, overlapPlot, stepPlot } from "./plots";
import { valueOf, type Entry } from "./Summary";
import { Card, cx, Segmented } from "./ui";

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "leg";

function timeRange([from, to]: [number, number]): string {
  // Times are in ps in the files; long runs read better in ns.
  return to >= 1000 ? `${formatNumber(from / 1000, 2)} – ${formatNumber(to / 1000, 2)} ns` : `${from} – ${to} ps`;
}

function Windows({ analysis }: { analysis: LegAnalysis }) {
  const thinned = analysis.files.some((f) => f.dhdl || f.uNk);
  const kept = (part: { kept: number; g: number } | undefined) => (part ? `${part.kept.toLocaleString("en-US")} · g ${formatNumber(part.g, 1)}` : "–");
  // What the reader noted for every file is said once, not on every row.
  const shared = analysis.files.length > 1 ? (analysis.files[0]?.notes ?? []).filter((note) => analysis.files.every((f) => f.notes.includes(note))) : [];
  // AMBER writes dV/dλ and the MBAR energies at intervals of their own: then both row counts are shown.
  const twoCounts = analysis.files.some((f) => f.potentialRows !== undefined && f.potentialRows !== f.rows);
  const head = "border-b border-line bg-raised/40 px-4 py-2 font-medium";
  const cell = "border-b border-line/60 px-4 py-2 tabular-nums";
  return (
    <Card className="overflow-hidden">
      <div className="px-5 pb-3 pt-4">
        <h3 className="text-[14px] font-semibold tracking-tight text-ink">Windows</h3>
        <p className="mt-0.5 text-[12.5px] leading-snug text-muted">
          {thinned ? "Rows kept after thinning and the statistical inefficiency g (rows per independent sample), measured on dH/dλ for TI and on the energy difference to the next state for BAR and MBAR." : "Every row of every file is used."}
        </p>
        {shared.map((note) => (
          <p key={note} className="mt-1 text-[12.5px] leading-snug text-muted">
            In every file: {note.charAt(0).toLowerCase() + note.slice(1)}
          </p>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-separate border-spacing-0 text-[13px]">
          <thead>
            <tr className="text-[12px] text-muted">
              <th className={cx(head, "text-right")}>State</th>
              <th className={cx(head, "text-left")}>λ</th>
              <th className={cx(head, "whitespace-nowrap text-right")}>{twoCounts ? "Rows: dV/dλ · energies" : "Rows"}</th>
              <th className={cx(head, "text-right")}>Time</th>
              {thinned && <th className={cx(head, "text-right")}>Kept for TI</th>}
              {thinned && <th className={cx(head, "text-right")}>Kept for BAR, MBAR</th>}
              <th className={cx(head, "text-left")}>File</th>
            </tr>
          </thead>
          <tbody>
            {analysis.files.map((file, i) => (
              <tr key={file.path}>
                <td className={cx(cell, "text-right text-muted")}>{i}</td>
                <td className={cx(cell, "text-left text-ink")}>{file.sampledStates > 1 ? `${file.sampledStates} states` : formatLambda(file.lambda)}</td>
                <td className={cx(cell, "whitespace-nowrap text-right text-ink")}>
                  {file.rows.toLocaleString("en-US")}
                  {twoCounts && ` · ${file.potentialRows === undefined ? "–" : file.potentialRows.toLocaleString("en-US")}`}
                </td>
                <td className={cx(cell, "whitespace-nowrap text-right text-muted")}>{timeRange(file.timeRange)}</td>
                {thinned && <td className={cx(cell, "whitespace-nowrap text-right text-ink")}>{kept(file.dhdl)}</td>}
                {thinned && <td className={cx(cell, "whitespace-nowrap text-right text-ink")}>{kept(file.uNk)}</td>}
                <td className={cx(cell, "text-left text-muted")}>
                  <span className="break-all">{file.path}</span>
                  {file.notes
                    .filter((note) => !shared.includes(note))
                    .map((note) => (
                      <span key={note} className="mt-0.5 block text-[12px] text-ink">
                        {note}
                      </span>
                    ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export function LegDetail({
  label,
  entry,
  token,
  unit,
  theme,
  convergence,
  estimator,
  onEstimator,
}: {
  label: string;
  entry: Entry<LegAnalysis> | undefined;
  token: object;
  unit: EnergyUnit;
  theme: ChartTheme;
  convergence: Entry<ConvergencePoint[]> | undefined;
  estimator: EstimatorName;
  onEstimator: (name: EstimatorName) => void;
}) {
  const a = valueOf(entry);
  const stale = entry !== undefined && entry.token !== token;
  const steps = useMemo(() => (a ? stepPoints(a, unit) : []), [a, unit]);
  const decimals = useMemo(() => decimalsFor(steps.map((p) => p.error)), [steps]);
  const stepFigure = useMemo<FigureBuilder | null>(() => (steps.length > 0 ? (width) => stepPlot(steps, unit, decimals, theme, width) : null), [steps, unit, decimals, theme]);
  const overlap = useMemo<FigureBuilder | null>(() => {
    if (!a?.mbar) return null;
    const cells = overlapCells(a);
    const names = a.mbar.states.map(formatLambda);
    return (width) => overlapPlot(cells, names, theme, width);
  }, [a, theme]);
  const dhdl = useMemo(() => (a ? dhdlPoints(a, unit) : []), [a, unit]);
  const dhdlFigure = useMemo<FigureBuilder | null>(() => (dhdl.length > 0 ? (width) => dhdlPlot(dhdl, unit, decimals, theme, width) : null), [dhdl, unit, decimals, theme]);
  const available = ESTIMATORS.filter((name) => a && (name === "TI" ? a.ti : name === "BAR" ? a.bar : a.mbar));
  const points = valueOf(convergence);
  const rows = useMemo(() => (a && points ? convergenceRows(points, unit, a.temperature) : []), [a, points, unit]);
  const all = a && (estimator === "TI" ? a.ti : estimator === "BAR" ? a.bar : a.mbar);
  const convergenceFigure = useMemo<FigureBuilder | null>(() => {
    if (!a || !all || rows.length === 0) return null;
    const total = inUnit(all.total, unit, a.temperature);
    return (width) => convergencePlot(rows, total, unit, decimals, theme, width);
  }, [a, all, rows, unit, decimals, theme]);

  if (!entry) {
    return (
      <Card className="px-5 py-10 text-center text-[13.5px] text-muted">
        <span className="mr-2 inline-block size-2 animate-pulse rounded-full bg-accent align-middle" />
        Computing {label}…
      </Card>
    );
  }
  if (!a) {
    return (
      <Card className="px-5 py-5">
        <h2 className="text-[15px] font-semibold text-ink">{label}</h2>
        <p role="alert" className="mt-2 text-[13.5px] leading-relaxed text-warn">
          {"error" in entry.value ? entry.value.error : ""}
        </p>
      </Card>
    );
  }

  const states = (a.mbar ?? a.bar ?? a.ti)?.states.length ?? 0;
  const missing = ESTIMATORS.filter((name) => a.unavailable[name]);
  const file = slug(label);
  const convergenceFailed = convergence && "error" in convergence.value ? convergence.value.error : null;
  return (
    <section className="space-y-4" aria-label={label}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-1">
        <h2 className="text-[19px] font-semibold tracking-tight text-ink">{label}</h2>
        <p className="text-[13px] text-muted">
          {states > 0 ? `${states} states · ` : ""}{a.files.length} {a.files.length === 1 ? "file" : "windows"} · {a.temperature} K · λ: {a.lambdaNames.join(", ")}
        </p>
      </div>

      {(a.warnings.length > 0 || missing.length > 0) && (
        <Card className="divide-y divide-line/70 overflow-hidden">
          {a.warnings.map((warning) => (
            <p key={warning} className="flex gap-2.5 px-4 py-2.5 text-[13px] leading-relaxed text-ink">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-label="Warning" />
              {warning}
            </p>
          ))}
          {missing.map((name) => (
            <p key={name} className="px-4 py-2.5 text-[13px] leading-relaxed text-muted">
              <span className="font-medium text-ink">No {name} result.</span> {a.unavailable[name]}
            </p>
          ))}
        </Card>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <FigureCard
          title="ΔG between neighbouring states"
          caption="Each dot sits between the two states it connects. Where the estimators disagree, that step needs more sampling or a state in between."
          build={stepFigure}
          table={stepFigure ? stepTable(steps, unit) : null}
          decimals={decimals + 1}
          fileName={`${file}-steps`}
          background={theme.surface}
          stale={stale}
          empty="No estimator has a result for this leg."
        />
        <FigureCard
          title="Overlap between states"
          caption="Share of the samples of the row state that could as well belong to the column state (MBAR). Neighbours below 0.03 are named above."
          build={overlap}
          table={overlap ? overlapTable(a) : null}
          decimals={3}
          fileName={`${file}-overlap`}
          background={theme.surface}
          stale={stale}
          empty={a.unavailable.MBAR ?? "No MBAR result."}
        />
        <FigureCard
          title="⟨dH/dλ⟩ along λ"
          caption="The curve thermodynamic integration sums up: the area under it is the TI result. Sharp bends between two states call for a state in between."
          build={dhdlFigure}
          table={dhdlFigure ? dhdlTable(dhdl, unit) : null}
          decimals={decimals + 1}
          fileName={`${file}-dhdl`}
          background={theme.surface}
          stale={stale}
          empty={a.unavailable.TI ?? "No λ component changes along this leg."}
        />
        <FigureCard
          title="Convergence"
          caption="ΔG from the first part of every window (forward) and from the last part (backward). Both should settle on the dashed value well before 100 %."
          build={convergenceFigure}
          table={convergenceFigure ? convergenceTable(rows, unit) : null}
          decimals={decimals + 1}
          fileName={`${file}-convergence-${estimator.toLowerCase()}`}
          background={theme.surface}
          stale={stale || (convergence !== undefined && convergence.token !== token)}
          controls={available.length > 1 ? <Segmented value={estimator} options={available.map((name) => ({ value: name, label: name }))} onChange={onEstimator} className="w-[156px] shrink-0" /> : undefined}
          empty={convergenceFailed ?? (available.length === 0 ? "No estimator has a result for this leg." : "Computing…")}
        />
      </div>

      <Windows analysis={a} />
    </section>
  );
}
