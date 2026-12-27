import { analyzePrepared, convergenceOfPrepared, groupLegs, prepareLeg, repeatedInXvg, type AnalysisOptions, type Leg, type LegAnalysis, type ParsedFile, type Prepared, type RejectedFile } from "./analysis";
import type { ConvergencePoint, EstimatorName } from "./convergence";
import { openFiles, type Progress } from "./openFiles";
import type { PickedFile } from "./readInput";

/** What the page needs to list a leg before anything is computed. */
export interface LegInfo {
  id: string;
  label: string;
  lambdaNames: string[];
  /** Temperature in K. */
  temperature: number;
  files: number;
  rows: number;
}

export interface Loaded {
  legs: LegInfo[];
  rejected: RejectedFile[];
  /** Files of other kinds that were picked too and left alone. */
  ignored: number;
}

/**
 * The files that are open and what was worked out from them. Lives in the worker, so the page
 * names the files once and asks for results by leg afterwards.
 */
export class Session {
  private files = new Map<string, ParsedFile>();
  private rejected = new Map<string, RejectedFile>();
  private ignored = 0;
  private legs: Leg[] = [];
  /** The rows the estimators use, by leg, for one choice of options. */
  private prepared = new Map<string, Prepared>();
  private preparedFor = "";

  /** Lets go of all files. */
  close(): void {
    this.files.clear();
    this.rejected.clear();
    this.ignored = 0;
    this.legs = [];
    this.prepared.clear();
  }

  /**
   * Reads the files. With `append` they join the ones already open; a path seen before is
   * replaced. Fails with the reason when there is nothing to use among them, or no leg at the end.
   */
  async open(picked: PickedFile[], append: boolean, progress?: Progress): Promise<Loaded> {
    // The old files go first: the memory may not hold both.
    if (!append) this.close();
    const { parsed, rejected, ignored, read } = await openFiles(picked, progress);
    if (read === 0) {
      const why = rejected[0]?.reason ?? "GROMACS dhdl.xvg and .edr files and AMBER .out / .mdout files are read, also gzipped.";
      throw new Error(`${picked.length === 1 ? "The file" : `None of the ${picked.length} files`} could ${picked.length === 1 ? "not " : ""}be used. ${why}`);
    }
    this.ignored += ignored;
    for (const file of parsed) {
      this.files.set(file.path, file);
      this.rejected.delete(file.path);
    }
    for (const file of rejected) {
      this.rejected.set(file.path, file);
      this.files.delete(file.path);
    }
    // A window that is there as an .edr and as the dhdl.xvg written from it is read once, from the .xvg.
    for (const { file, twin } of repeatedInXvg([...this.files.values()])) {
      this.files.delete(file.path);
      this.rejected.set(file.path, {
        name: file.name,
        path: file.path,
        reason: `Left out: the same window is read from ${twin.name} in this folder, so that no sample counts twice.`,
      });
    }
    this.legs = groupLegs([...this.files.values()]);
    this.prepared.clear();
    if (this.legs.length === 0) {
      this.close();
      const first = rejected.find((file) => !file.quiet);
      throw new Error(`${read === 1 ? "The file is not" : `None of the ${read} files is`} the output of a free-energy run (GROMACS dhdl.xvg or .edr, AMBER output).${first ? ` ${first.name}: ${first.reason}` : ""}`);
    }
    return {
      legs: this.legs.map((leg) => ({
        id: leg.id,
        label: leg.label,
        lambdaNames: leg.lambdaNames,
        temperature: leg.temperature,
        files: leg.files.length,
        rows: leg.files.reduce((n, f) => n + f.data.time.length, 0),
      })),
      rejected: [...this.rejected.values()],
      ignored: this.ignored,
    };
  }

  private leg(id: string): Leg {
    const leg = this.legs.find((l) => l.id === id);
    if (!leg) throw new Error(`No leg "${id}" is open (open: ${this.legs.map((l) => l.id).join(", ") || "none"}).`);
    return leg;
  }

  private rows(leg: Leg, options: AnalysisOptions): Prepared {
    const wanted = `${options.thin}|${options.thin && options.removeBurnin}`;
    if (wanted !== this.preparedFor) {
      // The rows of the options before take as much memory as these.
      this.prepared.clear();
      this.preparedFor = wanted;
    }
    let prepared = this.prepared.get(leg.id);
    if (!prepared) {
      prepared = prepareLeg(leg, options);
      this.prepared.set(leg.id, prepared);
    }
    return prepared;
  }

  analyze(legId: string, options: AnalysisOptions): LegAnalysis {
    const leg = this.leg(legId);
    return analyzePrepared(leg, this.rows(leg, options));
  }

  convergence(legId: string, estimator: EstimatorName, options: AnalysisOptions, num = 10): ConvergencePoint[] {
    const leg = this.leg(legId);
    return convergenceOfPrepared(leg, this.rows(leg, options), estimator, num);
  }
}
