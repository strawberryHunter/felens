import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Landing } from "./components/Landing";
import { LegDetail } from "./components/LegDetail";
import { Rail } from "./components/Rail";
import { Summary, valueOf, type Entry } from "./components/Summary";
import { TopBar } from "./components/TopBar";
import type { AnalysisOptions, LegAnalysis, RejectedFile } from "./lib/analysis";
import type { EnergyUnit } from "./lib/constants";
import type { ConvergencePoint, EstimatorName } from "./lib/convergence";
import { ESTIMATORS } from "./lib/figureData";
import { readPicked, type PickedFile } from "./lib/readInput";
import type { LegInfo } from "./lib/session";
import { pickedFromDrop, pickedFromInput, pickedFromSample } from "./pick";
import { chartTheme, useTheme } from "./theme";
import { AnalysisClient } from "./worker/client";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export default function App() {
  const { mode, setMode, dark } = useTheme();
  const theme = useMemo(() => chartTheme(dark), [dark]);
  const clientRef = useRef<AnalysisClient | null>(null);
  const client = () => (clientRef.current ??= new AnalysisClient());

  const [legs, setLegs] = useState<LegInfo[]>([]);
  const [rejected, setRejected] = useState<RejectedFile[]>([]);
  const [ignored, setIgnored] = useState(0);
  const [options, setOptions] = useState<AnalysisOptions>({ thin: true, removeBurnin: false });
  const [unit, setUnit] = useState<EnergyUnit>("kcal/mol");
  const [results, setResults] = useState<Record<string, Entry<LegAnalysis>>>({});
  const [convergence, setConvergence] = useState<Record<string, Entry<ConvergencePoint[]>>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [signs, setSigns] = useState<Record<string, 1 | -1>>({});
  const [wanted, setWanted] = useState<EstimatorName>("MBAR");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  // One token per set of files and options: a result that answers an older token is out of date.
  const token = useMemo(() => ({ legs, options }), [legs, options]);
  const current = useRef(token);
  current.current = token;
  const asked = useRef(new Map<string, object>());
  const hasLegs = legs.length > 0;
  const workspaceOpen = useRef(false);
  workspaceOpen.current = hasLegs;
  const inputRejected = useRef<RejectedFile[]>([]);
  const inputIgnored = useRef(0);

  const open = useCallback(async (pick: () => Promise<PickedFile[]> | PickedFile[], add: boolean) => {
    // After "close all" the worker still holds the old files: adding only makes sense while legs are on screen.
    const append = add && workspaceOpen.current;
    setError(null);
    setBusy("Reading the files…");
    try {
      const picked = await pick();
      if (picked.length === 0) return;
      setBusy(`Reading ${picked.length.toLocaleString("en-US")} ${picked.length === 1 ? "file" : "files"}…`);
      const input = await readPicked(picked);
      if (input.sources.length === 0) {
        const why = input.rejected[0]?.reason ?? "GROMACS dhdl.xvg and .edr files and AMBER .out / .mdout files are read, also gzipped.";
        throw new Error(`${picked.length === 1 ? "The file" : `None of the ${picked.length} files`} could not be used. ${why}`);
      }
      const loaded = await client().load(input.sources, append);
      if (loaded.legs.length === 0) {
        const first = loaded.rejected[0];
        throw new Error(`${input.sources.length === 1 ? "The file is not" : `None of the ${input.sources.length} files is`} the output of a free-energy run (GROMACS dhdl.xvg or .edr, AMBER output).${first ? ` ${first.name}: ${first.reason}` : ""}`);
      }
      inputRejected.current = append ? [...inputRejected.current, ...input.rejected] : input.rejected;
      inputIgnored.current = (append ? inputIgnored.current : 0) + input.ignored;
      setResults({});
      setConvergence({});
      // Files that are fine but hold nothing for this analysis (energy files without free-energy data) are counted, not listed.
      const unused = [...inputRejected.current, ...loaded.rejected];
      setRejected(unused.filter((file) => !file.quiet));
      setIgnored(inputIgnored.current + unused.filter((file) => file.quiet).length);
      setLegs(loaded.legs);
      setSelected((id) => (id && loaded.legs.some((leg) => leg.id === id) ? id : loaded.legs[0].id));
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(null);
    }
  }, []);

  const close = useCallback(() => {
    setLegs([]);
    setResults({});
    setConvergence({});
    setRejected([]);
    setIgnored(0);
    setSelected(null);
    setSigns({});
    setError(null);
  }, []);

  // The estimators of every leg, one leg after the other, whenever the files or the options change.
  useEffect(() => {
    if (token.legs.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const leg of token.legs) {
        let value: LegAnalysis | { error: string };
        try {
          value = await client().analyze(leg.id, token.options);
        } catch (failure) {
          value = { error: message(failure) };
        }
        if (cancelled) return;
        setResults((old) => ({ ...old, [leg.id]: { token, value } }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const analysis = selected ? valueOf(results[selected]) : undefined;
  const available = ESTIMATORS.filter((name) => analysis && (name === "TI" ? analysis.ti : name === "BAR" ? analysis.bar : analysis.mbar));
  const estimator = available.includes(wanted) ? wanted : (available[available.length - 1] ?? wanted);
  const key = `${selected}|${estimator}`;

  // The convergence of the leg on screen, once its analysis for the current options is in.
  useEffect(() => {
    if (!selected || !analysis || results[selected]?.token !== token || !available.includes(estimator)) return;
    if (convergence[key]?.token === token || asked.current.get(key) === token) return;
    asked.current.set(key, token);
    client()
      .convergence(selected, estimator, token.options)
      .then(
        (value): ConvergencePoint[] | { error: string } => value,
        (failure: unknown) => ({ error: message(failure) }),
      )
      .then((value) => {
        if (current.current === token) setConvergence((old) => ({ ...old, [key]: { token, value } }));
      });
  });

  // Files can be dropped anywhere on the page.
  useEffect(() => {
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      setDragging(true);
    };
    const leave = (event: DragEvent) => {
      if (event.relatedTarget === null) setDragging(false);
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer) return;
      event.preventDefault();
      setDragging(false);
      const picked = pickedFromDrop(event.dataTransfer);
      void open(() => picked, true);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [open]);

  const fromInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (files && files.length > 0) {
      const picked = pickedFromInput(files);
      void open(() => picked, true);
    }
    event.target.value = "";
  };
  const selectedLeg = legs.find((leg) => leg.id === selected);

  return (
    <div className="min-h-screen bg-bg text-ink">
      <TopBar theme={mode} onTheme={setMode} onFiles={() => fileInput.current?.click()} onFolder={() => folderInput.current?.click()} onHome={close} />
      <input ref={fileInput} type="file" multiple accept=".xvg,.edr,.out,.mdout,.gz" hidden onChange={fromInput} />
      <input ref={folderInput} type="file" hidden onChange={fromInput} {...({ webkitdirectory: "" } as Record<string, string>)} />
      {!hasLegs ? (
        <Landing
          onFiles={() => fileInput.current?.click()}
          onFolder={() => folderInput.current?.click()}
          onSample={() => void open(() => pickedFromSample(`${import.meta.env.BASE_URL}samples/benzene`), false)}
          busy={busy}
          error={error}
          dragging={dragging}
        />
      ) : (
        <div className="mx-auto flex max-w-[1500px] flex-col gap-5 px-4 py-5 lg:flex-row">
          <Rail legs={legs} selected={selected} onSelect={setSelected} options={options} onOptions={setOptions} rejected={rejected} ignored={ignored} busy={busy} onClose={close} />
          <main className="min-w-0 flex-1 space-y-5">
            {error && (
              <p role="alert" className="rounded-xl border border-warn/30 bg-warn/10 px-4 py-2.5 text-[13.5px] leading-relaxed text-ink">
                {error}
              </p>
            )}
            <Summary
              legs={legs}
              results={results}
              token={token}
              unit={unit}
              onUnit={setUnit}
              signs={signs}
              onSign={(id, sign) => setSigns((old) => ({ ...old, [id]: sign }))}
              selected={selected}
              onSelect={setSelected}
            />
            {selectedLeg && (
              <LegDetail key={selectedLeg.id} label={selectedLeg.label} entry={results[selectedLeg.id]} token={token} unit={unit} theme={theme} convergence={convergence[key]} estimator={estimator} onEstimator={setWanted} />
            )}
          </main>
          {dragging && (
            <div className="pointer-events-none fixed inset-3 z-40 grid place-items-center rounded-3xl border-2 border-dashed border-accent bg-bg/80 text-[17px] font-semibold text-ink backdrop-blur-sm">Drop to add the files</div>
          )}
        </div>
      )}
    </div>
  );
}
