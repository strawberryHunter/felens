import { Download, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { sumLegs, type Estimate, type LegAnalysis } from "../lib/analysis";
import type { EnergyUnit } from "../lib/constants";
import { ESTIMATORS } from "../lib/figureData";
import { decimalsFor, formatNumber, inUnit, resultsCsv } from "../lib/format";
import { legsOf, pairLegs, pairResult, pairRow, pairWarnings, type Pair } from "../lib/pairs";
import type { LegInfo } from "../lib/session";
import { download } from "../pick";
import { Button, Card, cx, Segmented } from "./ui";

/** A result of the worker, with the request it answers: an older one is shown dimmed until the new one is in. */
export interface Entry<T> {
  token: object;
  value: T | { error: string };
}

export function valueOf<T extends object>(entry: Entry<T> | undefined): T | undefined {
  return entry && !("error" in entry.value) ? entry.value : undefined;
}

const UNITS: { value: EnergyUnit; label: string }[] = [
  { value: "kcal/mol", label: "kcal/mol" },
  { value: "kJ/mol", label: "kJ/mol" },
  { value: "kT", label: "kT" },
];

/** What the table adds up: complex minus solvent for every pair of legs, or all legs with signs the user sets. */
export type SumView = "pairs" | "all";

const VIEWS: { value: SumView; label: string; title: string }[] = [
  { value: "pairs", label: "Complex − solvent", title: "One result for each two legs whose folder names differ only in the word for complex and solvent" },
  { value: "all", label: "All legs", title: "One sum of all legs, each with the sign you choose" },
];

const PULSE = <span className="inline-block h-3 w-24 animate-pulse rounded bg-raised align-middle" />;

function Value({ estimate, decimals, reason }: { estimate: Estimate | undefined; decimals: number; reason?: string }) {
  if (!estimate || !Number.isFinite(estimate.deltaF)) {
    return (
      <span className="text-muted" title={reason}>
        –
      </span>
    );
  }
  return (
    <>
      <span className="font-semibold text-ink">{formatNumber(estimate.deltaF, decimals)}</span>
      {Number.isFinite(estimate.dDeltaF) && <span className="text-muted"> ± {formatNumber(estimate.dDeltaF, decimals)}</span>}
    </>
  );
}

/** How many warnings a leg has. Their texts are in the tooltip, and below the table when the leg is selected. */
function WarningCount({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
    <span title={warnings.join("\n")} className="flex shrink-0 items-center gap-1 whitespace-nowrap text-[12.5px] text-muted">
      <TriangleAlert className="size-4 text-warn" aria-hidden />
      {warnings.length}
      <span className="sr-only sm:not-sr-only">{warnings.length === 1 ? "warning" : "warnings"}</span>
    </span>
  );
}

function HeadRow({ title, states, unit }: { title: string; states?: string; unit: EnergyUnit }) {
  const cell = "border-y border-line bg-raised/40 py-2 font-medium";
  return (
    <tr className="text-[12px] text-muted">
      <th colSpan={states ? undefined : 2} className={cx(cell, "px-5 text-left")}>
        {title}
      </th>
      {states && <th className={cx(cell, "px-3 text-right")}>{states}</th>}
      {ESTIMATORS.map((name) => (
        <th key={name} className={cx(cell, "px-5 text-right")}>
          {name} <span className="font-normal">({unit})</span>
        </th>
      ))}
    </tr>
  );
}

/** How a row of the table looks that can be selected. */
const rowClass = (selected: boolean, stale: boolean | undefined) => cx("cursor-pointer transition-colors", selected ? "bg-accent/[0.06]" : "hover:bg-raised/50", stale && "opacity-50");

/** Complex minus solvent for one pair. A reason that holds for every estimator takes the place of the numbers. */
function PairLine({
  pair,
  results,
  analyses,
  token,
  unit,
  decimals,
  selected,
  onSelect,
}: {
  pair: Pair;
  results: Record<string, Entry<LegAnalysis>>;
  analyses: ReadonlyMap<string, LegAnalysis>;
  token: object;
  unit: EnergyUnit;
  decimals: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const legs = legsOf(pair);
  const waiting = !pair.problem && legs.some((id) => !results[id]);
  const cells = ESTIMATORS.map((name) => pairResult(pair, analyses, name, unit));
  const reason = cells.every((cell) => "reason" in cell) ? cells.find((cell) => !cell.absent)?.reason : undefined;
  return (
    <tr onClick={onSelect} aria-selected={selected} className={rowClass(selected, legs.some((id) => results[id] && results[id].token !== token))}>
      <td colSpan={2} className="border-b border-line/70 px-5 py-3">
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="font-medium text-ink">{pair.name || pair.formula}</span>
          {pair.name && <span className="text-[12.5px] text-muted">{pair.formula}</span>}
          <WarningCount warnings={pairWarnings(pair, analyses)} />
        </span>
      </td>
      {!waiting && reason ? (
        <td colSpan={3} className="border-b border-line/70 px-5 py-3 text-right text-[13px] text-warn">
          {reason}
        </td>
      ) : (
        cells.map((cell, i) => (
          <td key={ESTIMATORS[i]} className="whitespace-nowrap border-b border-line/70 px-5 py-3 text-right tabular-nums">
            {waiting ? PULSE : "reason" in cell ? <Value estimate={undefined} decimals={decimals} reason={cell.reason} /> : <Value estimate={cell} decimals={decimals} />}
          </td>
        ))
      )}
    </tr>
  );
}

export function Summary({
  legs,
  results,
  token,
  unit,
  onUnit,
  view,
  onView,
  signs,
  onSign,
  selected,
  onSelect,
}: {
  legs: LegInfo[];
  results: Record<string, Entry<LegAnalysis>>;
  token: object;
  unit: EnergyUnit;
  onUnit: (unit: EnergyUnit) => void;
  view: SumView;
  onView: (view: SumView) => void;
  signs: Record<string, 1 | -1>;
  onSign: (id: string, sign: 1 | -1) => void;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  const analyses = legs.map((leg) => valueOf(results[leg.id]));
  const total = (a: LegAnalysis | undefined, name: (typeof ESTIMATORS)[number]): Estimate | undefined => {
    const r = a && (name === "TI" ? a.ti : name === "BAR" ? a.bar : a.mbar);
    return a && r ? inUnit(r.total, unit, a.temperature) : undefined;
  };
  const all = analyses.flatMap((a) => ESTIMATORS.map((name) => total(a, name)));
  const decimals = decimalsFor(all.map((e) => e?.dDeltaF ?? Number.NaN));
  const done = analyses.filter((a): a is LegAnalysis => a !== undefined);
  // kT is a different amount of energy at every temperature: legs at different temperatures cannot be added in kT.
  const mixed = unit === "kT" && new Set(legs.map((l) => l.temperature)).size > 1;
  const pairs = useMemo(() => pairLegs(legs), [legs]);
  const paired = view === "pairs" && pairs.length > 0;
  const byId = new Map(done.map((a) => [a.id, a]));
  const inSolvent = new Set(pairs.flatMap((pair) => pair.parts.map((part) => part.solvent)));
  const sign = (id: string) => signs[id] ?? (inSolvent.has(id) ? -1 : 1);
  // With several pairs only some legs are listed below them: those of the pair the selected leg is in, or those in no pair.
  const chosen = pairs.find((pair) => legsOf(pair).some((id) => id === selected));
  const listed = !paired || pairs.length === 1 ? legs : legs.filter(({ id }) => (chosen ? legsOf(chosen).includes(id) : !pairs.some((pair) => legsOf(pair).includes(id))));
  const heading = !paired || pairs.length === 1 ? "Leg" : chosen ? `Legs of ${chosen.name || chosen.formula}` : "Legs without a pair";
  const temperatures = [...new Set(legs.map((l) => l.temperature))].join(" / ");
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 px-5 pb-3 pt-4">
        <h2 className="mr-auto text-[15px] font-semibold tracking-tight text-ink">Free energy difference</h2>
        {pairs.length > 0 && <Segmented value={view} options={VIEWS} onChange={onView} className="w-[230px]" />}
        <Segmented value={unit} options={UNITS} onChange={onUnit} className="w-[230px]" />
        <Button
          size="sm"
          icon={<Download className="size-3.5" />}
          disabled={done.length === 0}
          onClick={() => {
            setFailure(null);
            download("felens-results.csv", new Blob([resultsCsv(done, unit, paired ? pairs.map((pair) => pairRow(pair, byId, unit)) : [])], { type: "text/csv" })).catch((error: unknown) => setFailure(error instanceof Error ? error.message : String(error)));
          }}
        >
          CSV
        </Button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-[14px]">
          <thead>{paired ? <HeadRow title="Complex − solvent" unit={unit} /> : <HeadRow title="Leg" states="States" unit={unit} />}</thead>
          <tbody>
            {paired &&
              pairs.map((pair) => (
                <PairLine
                  key={legsOf(pair).join()}
                  pair={pair}
                  results={results}
                  analyses={byId}
                  token={token}
                  unit={unit}
                  decimals={decimals}
                  selected={pairs.length > 1 && pair === chosen}
                  onSelect={() => onSelect(legsOf(pair)[0])}
                />
              ))}
            {paired && <HeadRow title={heading} states="States" unit={unit} />}
            {listed.map((leg) => {
              const entry = results[leg.id];
              const a = byId.get(leg.id);
              const failed = entry && "error" in entry.value ? entry.value.error : null;
              const states = a ? (a.mbar ?? a.bar ?? a.ti)?.states.length : undefined;
              return (
                <tr
                  key={leg.id}
                  onClick={() => onSelect(leg.id)}
                  aria-selected={leg.id === selected}
                  className={rowClass(leg.id === selected, entry && entry.token !== token)}
                >
                  <td className="border-b border-line/70 px-5 py-3">
                    <span className="flex items-center gap-2.5">
                      {legs.length > 1 && !paired && (
                        <button
                          type="button"
                          title={sign(leg.id) === 1 ? "Added in the sum. Click to subtract." : "Subtracted in the sum. Click to add."}
                          aria-label={`${leg.label}: ${sign(leg.id) === 1 ? "added in" : "subtracted from"} the sum`}
                          onClick={(event) => {
                            event.stopPropagation();
                            onSign(leg.id, sign(leg.id) === 1 ? -1 : 1);
                          }}
                          className="grid size-6 shrink-0 place-items-center rounded-md border border-line bg-surface text-[14px] font-semibold leading-none text-ink transition-colors hover:border-muted/50 hover:bg-raised"
                        >
                          {sign(leg.id) === 1 ? "+" : "−"}
                        </button>
                      )}
                      <span className="font-medium text-ink">{leg.label}</span>
                      {a && <WarningCount warnings={a.warnings} />}
                    </span>
                  </td>
                  <td className="border-b border-line/70 px-3 py-3 text-right tabular-nums text-muted">{states ?? ""}</td>
                  {failed ? (
                    <td colSpan={3} className="border-b border-line/70 px-5 py-3 text-right text-[13px] text-warn">
                      {failed}
                    </td>
                  ) : (
                    ESTIMATORS.map((name) => (
                      <td key={name} className="whitespace-nowrap border-b border-line/70 px-5 py-3 text-right tabular-nums">
                        {a ? <Value estimate={total(a, name)} decimals={decimals} reason={a.unavailable[name]} /> : PULSE}
                      </td>
                    ))
                  )}
                </tr>
              );
            })}
            {legs.length > 1 && !paired && (
              <tr className="bg-raised/30">
                <td className="px-5 py-3 font-medium text-ink" colSpan={2}>
                  Sum
                  <span className="ml-2 text-[12.5px] font-normal text-muted">{legs.map((leg, i) => `${sign(leg.id) === 1 ? (i === 0 ? "" : "+ ") : "− "}${leg.label}`).join(" ")}</span>
                </td>
                {ESTIMATORS.map((name) => (
                  <td key={name} className="whitespace-nowrap px-5 py-3 text-right tabular-nums">
                    <Value
                      estimate={mixed ? undefined : sumLegs(legs.map((leg, i) => ({ estimate: total(analyses[i], name), sign: sign(leg.id) })))}
                      decimals={decimals}
                      reason={mixed ? "The legs are at different temperatures: choose kJ/mol or kcal/mol to add them." : "A leg has no result for this estimator."}
                    />
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {failure && (
        <p role="alert" className="border-t border-line px-5 py-2 text-[12.5px] text-warn">
          {failure}
        </p>
      )}
      {paired && (
        <p className="border-t border-line px-5 pt-2.5 text-[12.5px] leading-relaxed text-muted">
          Two legs are subtracted when their folder names differ in one word only: complex, bound or protein against solvent, water, ligand or free. If λ turns ligand A into B, this is ΔΔG of binding, and negative means that B binds more strongly. If λ decouples the ligand, it is minus the
          binding free energy, before the standard-state correction for restraints.
        </p>
      )}
      <p className={cx("px-5 py-2.5 text-[12.5px] leading-relaxed text-muted", !paired && "border-t border-line")}>
        From the first to the last sampled state of each leg, ± one standard error, at {temperatures} K. The BAR error of a leg is the errors of its steps added in quadrature.
      </p>
    </Card>
  );
}
