import { Download, TriangleAlert } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { sumLegs, type Estimate, type LegAnalysis } from "../lib/analysis";
import type { EnergyUnit } from "../lib/constants";
import { ESTIMATORS } from "../lib/figureData";
import { closeNetwork, cycleName, cycleRow, findNetworks, offBy, openCycles, type Change } from "../lib/cycles";
import { decimalsFor, formatEstimate, formatNumber, inUnit, resultsCsv } from "../lib/format";
import { legsOf, pairLegs, pairResult, pairRow, pairWarnings, type NoResult, type Pair } from "../lib/pairs";
import { meanRow, repeatResult, repeatSets, spreadWarnings, type Repeat, type RepeatSet } from "../lib/repeats";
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

/** What the table adds up: complex minus solvent for every pair of legs, these pairs around cycles, or all legs with signs the user sets. */
export type SumView = "pairs" | "cycles" | "all";

const VIEWS: { value: SumView; label: string; title: string }[] = [
  { value: "pairs", label: "Complex − solvent", title: "One result for each two legs whose folder names differ only in the word for complex and solvent" },
  { value: "cycles", label: "Cycles", title: "The sum of the pairs around every cycle of ligands, which has to be zero, and the pairs after closure" },
  { value: "all", label: "All legs", title: "One sum of all legs, each with the sign you choose" },
];

/** How many cycles are listed before all are asked for. */
const CYCLES_SHOWN = 8;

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
const rowClass = (selected: boolean, stale: boolean | undefined, still = false) => cx("transition-colors", !still && "cursor-pointer", selected ? "bg-accent/[0.06]" : !still && "hover:bg-raised/50", stale && "opacity-50");

/** Complex minus solvent, a mean over repeats or the sum around a cycle. `before` stands below the numbers. A reason that holds for every estimator takes the place of the numbers. */
function ResultLine({
  title,
  note,
  warnings,
  cells,
  before,
  waiting,
  stale,
  decimals,
  selected,
  onSelect,
  children,
}: {
  title: string;
  note: string;
  warnings: string[];
  cells: (Estimate | NoResult)[];
  before?: (Estimate | NoResult)[];
  waiting: boolean;
  stale: boolean;
  decimals: number;
  selected: boolean;
  onSelect?: () => void;
  children?: ReactNode;
}) {
  const reason = cells.every((cell) => "reason" in cell) ? cells.find((cell) => !cell.absent)?.reason : undefined;
  return (
    <tr onClick={onSelect} aria-selected={selected} className={rowClass(selected, stale, !onSelect)}>
      <td colSpan={2} className="border-b border-line/70 px-5 py-3">
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          {children}
          <span className="font-medium text-ink">{title}</span>
          {note && <span className="text-[12.5px] text-muted">{note}</span>}
          <WarningCount warnings={warnings} />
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
            {!waiting && before && !("reason" in cell) && !("reason" in before[i]) && (
              <span className="block text-[12.5px] text-muted">
                was {formatEstimate(before[i], decimals)}
              </span>
            )}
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
  const [allCycles, setAllCycles] = useState(false);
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
  const paired = view !== "all" && pairs.length > 0;
  const byId = new Map(done.map((a) => [a.id, a]));
  const inSolvent = new Set(pairs.flatMap((pair) => pair.parts.map((part) => part.solvent)));
  const sign = (id: string) => signs[id] ?? (inSolvent.has(id) ? -1 : 1);
  // With several pairs only some legs are listed below them: those of the pair the selected leg is in, or those in no pair.
  const chosen = pairs.find((pair) => legsOf(pair).some((id) => id === selected));
  const listed = !paired ? [] : pairs.length === 1 ? legs : legs.filter(({ id }) => (chosen ? legsOf(chosen).includes(id) : !pairs.some((pair) => legsOf(pair).includes(id))));
  const heading = pairs.length === 1 ? "Leg" : chosen ? `Legs of ${chosen.name || chosen.formula}` : "Legs without a pair";
  const temperatures = [...new Set(legs.map((l) => l.temperature))].join(" / ");

  // What was run more than once is one line with its mean: pairs in one view, legs in the other.
  const pairSets = useMemo(() => repeatSets(pairs), [pairs]);
  const legSets = useMemo(() => repeatSets(legs.map((leg) => ({ name: leg.label, leg }))), [legs]);
  const setOf = (pair: Pair | undefined) => pairSets.find((set) => set.items.some((item) => item === pair));
  const lines = pairs.filter((pair) => (setOf(pair)?.items[0] ?? pair) === pair);
  const repeats = setOf(chosen);
  // Cycles run over these lines: a pair that was repeated counts once, with its mean.
  const names = lines.map((pair) => setOf(pair)?.name ?? pair.name);
  const networks = useMemo(() => findNetworks(names), [names.join("\n")]);
  const cycling = view === "cycles" && networks.length > 0;
  const items = legs.flatMap((leg) => {
    const set = legSets.find((one) => one.items.some((item) => item.leg === leg));
    return set && set.items[0].leg !== leg ? [] : [{ leg, set, label: set ? set.name || "All repeats" : leg.label }];
  });
  const legResult = (leg: LegInfo, name: (typeof ESTIMATORS)[number]): Estimate | NoResult => {
    const a = byId.get(leg.id);
    return total(a, name) ?? { reason: a ? (a.unavailable[name] ?? `No ${name} result.`) : "A leg has no result.", ...(a && { absent: true }) };
  };
  /** The mean of a set by every estimator, and what to warn about. */
  const meanOf = <T extends { name: string }>(set: RepeatSet<T>, ids: (item: T) => string[], resultOf: (item: T, name: (typeof ESTIMATORS)[number]) => Estimate | NoResult) => {
    const of = Object.fromEntries(ESTIMATORS.map((name) => [name, set.items.map((item): Repeat => ({ name: item.name, legs: ids(item), result: resultOf(item, name) }))])) as Record<(typeof ESTIMATORS)[number], Repeat[]>;
    return { results: ESTIMATORS.map((name) => repeatResult(of[name], byId, name)), warnings: spreadWarnings(of) };
  };
  const meanOfPairs = (set: RepeatSet<Pair>) => meanOf(set, legsOf, (pair, name) => pairResult(pair, byId, name, unit));
  const meanOfLegs = (set: (typeof legSets)[number]) => meanOf(set, (item) => [item.leg.id], (item, name) => legResult(item.leg, name));
  const itemTotal = (leg: LegInfo, set: (typeof legSets)[number] | undefined, name: (typeof ESTIMATORS)[number]): Estimate | undefined => {
    const result = set ? meanOfLegs(set).results[ESTIMATORS.indexOf(name)] : legResult(leg, name);
    return "reason" in result ? undefined : result;
  };
  /** The lines as changes from one ligand to another, by every estimator in turn. */
  const changes = () => {
    const of = lines.map((pair, i) => {
      const set = setOf(pair);
      return { name: names[i], legs: set ? set.items.flatMap(legsOf) : legsOf(pair), results: set ? meanOfPairs(set).results : ESTIMATORS.map((name) => pairResult(pair, byId, name, unit)) };
    });
    return ESTIMATORS.map((_, k) => of.map(({ name, legs, results }): Change => ({ name, legs, result: results[k] })));
  };
  const closures = (given: Change[][]) =>
    networks.map((network) => {
      const closed = ESTIMATORS.map((name, k) => closeNetwork(network, given[k], byId, name));
      const place = network.place && `${network.place}/`;
      return {
        cycles: network.cycles.map((cycle, i) => ({ name: `${place}${cycleName(network, cycle)}`, items: cycle.steps.map((step) => network.edges[step.edge].item), cells: closed.map((one) => one.cycles[i]) })),
        adjusted: network.edges.map(({ item }, i) => ({ item, cells: closed.map((one) => one.adjusted[i]) })),
      };
    });
  const isStale = (ids: string[]) => ids.some((id) => results[id] && results[id].token !== token);
  const csvRows = () => {
    const row = (name: string, kind: string, count: number, results: (Estimate | NoResult)[], temperature: number) => meanRow(name, kind, count, temperature, Object.fromEntries(ESTIMATORS.map((estimator, i) => [estimator, results[i]])));
    if (!paired) return legSets.map((set) => row(set.name, "total", set.items.length, meanOfLegs(set).results, set.items[0].leg.temperature));
    const pairRows = pairs.map((pair) => pairRow(pair, byId, unit));
    const byName = (results: (Estimate | NoResult)[]) => Object.fromEntries(ESTIMATORS.map((estimator, i) => [estimator, results[i]]));
    const given = networks.length > 0 ? changes() : [];
    const temperature = (item: number) => byId.get(given[0][item].legs[0])?.temperature ?? Number.NaN;
    const cycleRows = closures(given).flatMap(({ cycles, adjusted }) => [
      ...adjusted.map(({ item, cells }) => cycleRow(names[item], "complex - solvent after cycle closure", temperature(item), byName(cells))),
      ...cycles.map(({ name, items, cells }) => cycleRow(name, "sum around a cycle", temperature(items[0]), byName(cells))),
    ]);
    return [...pairSets.map((set) => row(set.name, "complex - solvent", set.items.length, meanOfPairs(set).results, pairRows[pairs.indexOf(set.items[0])].temperature)), ...pairRows, ...cycleRows];
  };

  const signButton = (id: string, label: string) => (
    <button
      type="button"
      title={sign(id) === 1 ? "Added in the sum. Click to subtract." : "Subtracted in the sum. Click to add."}
      aria-label={`${label}: ${sign(id) === 1 ? "added in" : "subtracted from"} the sum`}
      onClick={(event) => {
        event.stopPropagation();
        onSign(id, sign(id) === 1 ? -1 : 1);
      }}
      className="grid size-6 shrink-0 place-items-center rounded-md border border-line bg-surface text-[14px] font-semibold leading-none text-ink transition-colors hover:border-muted/50 hover:bg-raised"
    >
      {sign(id) === 1 ? "+" : "−"}
    </button>
  );
  const legLine = (leg: LegInfo, lead?: ReactNode) => {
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
            {lead}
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
  };
  const pairLine = (pair: Pair, isSelected: boolean) => (
    <ResultLine
      key={legsOf(pair).join()}
      title={pair.name || pair.formula}
      note={pair.name && pair.formula}
      warnings={pairWarnings(pair, byId)}
      cells={ESTIMATORS.map((name) => pairResult(pair, byId, name, unit))}
      waiting={!pair.problem && legsOf(pair).some((id) => !results[id])}
      stale={isStale(legsOf(pair))}
      decimals={decimals}
      selected={isSelected}
      onSelect={() => onSelect(legsOf(pair)[0])}
    />
  );
  const pairMeanLine = (set: RepeatSet<Pair>, isSelected: boolean) => {
    const ids = set.items.flatMap(legsOf);
    const { results: cells, warnings } = meanOfPairs(set);
    return (
      <ResultLine
        key={`mean ${ids.join()}`}
        title={set.name || set.items[0].formula}
        note={`${set.name ? `${set.items[0].formula} · ` : ""}mean of ${set.items.length} repeats`}
        warnings={warnings}
        cells={cells}
        waiting={!set.items.some((pair) => pair.problem) && ids.some((id) => !results[id])}
        stale={isStale(ids)}
        decimals={decimals}
        selected={isSelected}
        onSelect={() => onSelect(ids[0])}
      />
    );
  };
  const cycleLines = () => {
    const given = changes();
    const closed = closures(given);
    const legsIn = (items: number[]) => items.flatMap((item) => given[0][item].legs);
    const waits = (items: number[]) => legsIn(items).some((id) => !results[id]);
    const cycles = closed.flatMap((one) => one.cycles);
    const worst = (cells: (Estimate | NoResult)[]) => Math.max(...cells.map(offBy));
    // Sorted once all are there, so that the lines do not change places while results come in.
    if (!cycles.some(({ items }) => waits(items))) cycles.sort((a, b) => worst(b.cells) - worst(a.cells));
    const adjusted = closed.flatMap((one) => one.adjusted);
    // One result changes every pair of a network, so all of them wait for it.
    const waiting = waits(adjusted.map(({ item }) => item));
    return [
      ...(allCycles ? cycles : cycles.slice(0, CYCLES_SHOWN)).map(({ name, items, cells }) => (
        <ResultLine
          key={`cycle ${name}`}
          title={name}
          note=""
          warnings={waits(items) ? [] : openCycles(Object.fromEntries(ESTIMATORS.map((estimator, i) => [estimator, cells[i]])))}
          cells={cells}
          waiting={waits(items)}
          stale={isStale(legsIn(items))}
          decimals={decimals}
          selected={false}
        />
      )),
      cycles.length > CYCLES_SHOWN && !allCycles && (
        <tr key="more">
          <td colSpan={5} className="px-5 py-2.5">
            <Button size="sm" onClick={() => setAllCycles(true)}>
              {`Show all ${cycles.length} cycles`}
            </Button>
          </td>
        </tr>
      ),
      <HeadRow key="after" title="After closure" unit={unit} />,
      ...adjusted.map(({ item, cells }) => {
        const set = setOf(lines[item]);
        const { legs: ids } = given[0][item];
        return (
          <ResultLine
            key={`after ${names[item]}`}
            title={names[item]}
            note={set ? `mean of ${set.items.length} repeats` : ""}
            warnings={[]}
            cells={cells}
            before={given.map((one) => one[item].result)}
            waiting={waiting}
            stale={isStale(legs.map((leg) => leg.id))}
            decimals={decimals}
            selected={ids.some((id) => id === selected)}
            onSelect={() => onSelect(ids[0])}
          />
        );
      }),
    ];
  };
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 px-5 pb-3 pt-4">
        <h2 className="mr-auto text-[15px] font-semibold tracking-tight text-ink">Free energy difference</h2>
        {pairs.length > 0 && (
          <Segmented value={view === "cycles" && !cycling ? "pairs" : view} options={VIEWS.filter(({ value }) => value !== "cycles" || networks.length > 0)} onChange={onView} className={networks.length > 0 ? "w-[300px]" : "w-[230px]"} />
        )}
        <Segmented value={unit} options={UNITS} onChange={onUnit} className="w-[230px]" />
        <Button
          size="sm"
          icon={<Download className="size-3.5" />}
          disabled={done.length === 0}
          onClick={() => {
            setFailure(null);
            download("felens-results.csv", new Blob([resultsCsv(done, unit, csvRows())], { type: "text/csv" })).catch((error: unknown) => setFailure(error instanceof Error ? error.message : String(error)));
          }}
        >
          CSV
        </Button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-[14px]">
          <thead>{paired ? <HeadRow title={cycling ? "Sum around the cycle" : "Complex − solvent"} unit={unit} /> : <HeadRow title="Leg" states="States" unit={unit} />}</thead>
          <tbody>
            {cycling && cycleLines()}
            {paired &&
              !cycling &&
              lines.map((pair) => {
                const set = setOf(pair);
                return set ? pairMeanLine(set, lines.length > 1 && set === repeats) : pairLine(pair, lines.length > 1 && pair === chosen);
              })}
            {paired && !cycling && repeats && <HeadRow title={repeats.name ? `Repeats of ${repeats.name}` : "Repeats"} unit={unit} />}
            {paired && !cycling && repeats?.items.map((pair) => pairLine(pair, pair === chosen))}
            {paired && !cycling && <HeadRow title={heading} states="States" unit={unit} />}
            {(paired && !cycling ? listed : []).map((leg) => legLine(leg))}
            {!paired &&
              items.flatMap(({ leg, set, label }) => {
                const button = items.length > 1 && signButton(leg.id, label);
                if (!set) return [legLine(leg, button)];
                const ids = set.items.map((item) => item.leg.id);
                const { results: cells, warnings } = meanOfLegs(set);
                return [
                  <ResultLine
                    key={`mean ${leg.id}`}
                    title={label}
                    note={`mean of ${ids.length} repeats`}
                    warnings={warnings}
                    cells={cells}
                    waiting={ids.some((id) => !results[id])}
                    stale={isStale(ids)}
                    decimals={decimals}
                    selected={false}
                    onSelect={() => onSelect(leg.id)}
                  >
                    {button}
                  </ResultLine>,
                  ...set.items.map((item) => legLine(item.leg, <span className={items.length > 1 ? "w-6" : "w-2"} />)),
                ];
              })}
            {items.length > 1 && !paired && (
              <tr className="bg-raised/30">
                <td className="px-5 py-3 font-medium text-ink" colSpan={2}>
                  Sum
                  <span className="ml-2 text-[12.5px] font-normal text-muted">{items.map(({ leg, label }, i) => `${sign(leg.id) === 1 ? (i === 0 ? "" : "+ ") : "− "}${label}`).join(" ")}</span>
                </td>
                {ESTIMATORS.map((name) => (
                  <td key={name} className="whitespace-nowrap px-5 py-3 text-right tabular-nums">
                    <Value
                      estimate={mixed ? undefined : sumLegs(items.map(({ leg, set }) => ({ estimate: itemTotal(leg, set, name), sign: sign(leg.id) })))}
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
      {cycling && (
        <p className="border-t border-line px-5 pt-2.5 text-[12.5px] leading-relaxed text-muted">
          Changing A into B, B into C and C back into A has to add up to zero. What is left shows how far the pairs are off, and a sum of more than three times its error is marked. For every pair the shortest cycles it is in are listed. After closure the pairs fit each other: weighted
          least squares spreads the sums over them, more to the pairs with large errors. The errors after closure hold only where the cycles close within theirs, and closing does not show an error that all pairs share. The name A~B has to mean A at λ = 0.
        </p>
      )}
      {paired && !cycling && (
        <p className="border-t border-line px-5 pt-2.5 text-[12.5px] leading-relaxed text-muted">
          Two legs are subtracted when their folder names differ in one word only: complex, bound or protein against solvent, water, ligand or free. If λ turns ligand A into B, this is ΔΔG of binding, and negative means that B binds more strongly. If λ decouples the ligand, it is minus the
          binding free energy, before the standard-state correction for restraints.
        </p>
      )}
      <p className={cx("px-5 py-2.5 text-[12.5px] leading-relaxed text-muted", !paired && "border-t border-line")}>
        {(paired ? pairSets : legSets).length > 0 &&
          "Runs whose folder names differ only in the number after rep, repeat, replica, replicate, run, trial or seed are repeats. The error of their mean is SD/√n, from how far they lie apart; with two or three repeats it is itself uncertain. "}
        From the first to the last sampled state of each leg, ± one standard error, at {temperatures} K. The BAR error of a leg is the errors of its steps added in quadrature.
      </p>
    </Card>
  );
}
