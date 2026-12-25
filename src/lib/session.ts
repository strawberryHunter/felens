import { analyzePrepared, convergenceOfPrepared, groupLegs, parseFiles, prepareLeg, repeatedInXvg, type AnalysisOptions, type Leg, type LegAnalysis, type ParsedFile, type Prepared, type RejectedFile, type SourceFile } from "./analysis";
import type { ConvergencePoint, EstimatorName } from "./convergence";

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
}

/**
 * The files that are open and what was worked out from them. Lives in the worker, so the page
 * sends the text of a file once and asks for results by leg afterwards.
 */
export class Session {
  private files = new Map<string, ParsedFile>();
  private rejected = new Map<string, RejectedFile>();
  private legs: Leg[] = [];
  private prepared = new Map<string, Prepared>();

  /** Reads the files. With `append` they join the ones already open; a path seen before is replaced. */
  load(sources: SourceFile[], append: boolean): Loaded {
    if (!append) {
      this.files.clear();
      this.rejected.clear();
    }
    const { parsed, rejected } = parseFiles(sources);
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
    };
  }

  private leg(id: string): Leg {
    const leg = this.legs.find((l) => l.id === id);
    if (!leg) throw new Error(`No leg "${id}" is open (open: ${this.legs.map((l) => l.id).join(", ") || "none"}).`);
    return leg;
  }

  private rows(leg: Leg, options: AnalysisOptions): Prepared {
    const key = `${leg.id}|${options.thin}|${options.thin && options.removeBurnin}`;
    let prepared = this.prepared.get(key);
    if (!prepared) {
      prepared = prepareLeg(leg, options);
      this.prepared.set(key, prepared);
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
