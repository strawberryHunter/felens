import type { AnalysisOptions, LegAnalysis, SourceFile } from "../lib/analysis";
import type { ConvergencePoint, EstimatorName } from "../lib/convergence";
import { Session, type Loaded } from "../lib/session";
import { answer, type Envelope, type Reply, type Request } from "./protocol";

interface Waiting {
  request: Request;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

/** The part of a Worker the client uses; a stand-in can take its place in tests. */
export interface WorkerLike {
  postMessage(message: Envelope): void;
  onmessage: ((event: { data: Reply }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
  terminate?(): void;
}

const startWorker = (): WorkerLike => new Worker(new URL("./analysis.worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;

/**
 * The page's side of the analysis: every request is a promise that settles with the reply.
 * The work is done in a worker. Where a worker cannot start (the page was opened from disk, or
 * its host forbids workers) the same work is done on the page itself, which then waits while it runs.
 */
export class AnalysisClient {
  private worker: WorkerLike | null = null;
  private local: Session | null = null;
  private answered = false;
  private next = 1;
  private waiting = new Map<number, Waiting>();

  constructor(start: () => WorkerLike = startWorker) {
    try {
      this.worker = start();
    } catch (error) {
      console.warn("No worker could be started; the analysis runs on the page:", error);
      this.local = new Session();
      return;
    }
    this.worker.onmessage = (event) => {
      this.answered = true;
      this.settle(event.data);
    };
    this.worker.onerror = (event) => this.failed(event.message);
  }

  /** Where the work is done. */
  get place(): "worker" | "page" {
    return this.local ? "page" : "worker";
  }

  private settle(reply: Reply): void {
    const waiting = this.waiting.get(reply.id);
    if (!waiting) return;
    this.waiting.delete(reply.id);
    if (reply.ok) waiting.resolve(reply.result);
    else waiting.reject(new Error(reply.error));
  }

  private failed(reason: string | undefined): void {
    if (this.answered) {
      // The worker broke in the middle (out of memory, for one): the files it held are gone.
      const error = new Error(`The analysis stopped: ${reason || "the worker failed"}. Open the files again.`);
      for (const waiting of this.waiting.values()) waiting.reject(error);
      this.waiting.clear();
      return;
    }
    // The worker never answered: it did not start. Everything asked so far is done on the page instead.
    console.warn("The worker did not start; the analysis runs on the page:", reason);
    this.worker?.terminate?.();
    this.worker = null;
    const session = (this.local = new Session());
    const asked = [...this.waiting.entries()].sort(([a], [b]) => a - b);
    for (const [id, waiting] of asked) this.settle(answer(session, { id, request: waiting.request }));
  }

  private ask<T>(request: Request): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = this.next++;
      this.waiting.set(id, { request, resolve: resolve as (value: unknown) => void, reject });
      if (this.local) this.settle(answer(this.local, { id, request }));
      else this.worker?.postMessage({ id, request });
    });
  }

  load(files: SourceFile[], append: boolean): Promise<Loaded> {
    return this.ask({ kind: "load", files, append });
  }

  analyze(legId: string, options: AnalysisOptions): Promise<LegAnalysis> {
    return this.ask({ kind: "analyze", legId, options });
  }

  convergence(legId: string, estimator: EstimatorName, options: AnalysisOptions): Promise<ConvergencePoint[]> {
    return this.ask({ kind: "convergence", legId, estimator, options });
  }
}
