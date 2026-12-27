import type { AnalysisOptions, LegAnalysis } from "../lib/analysis";
import type { ConvergencePoint, EstimatorName } from "../lib/convergence";
import type { Progress } from "../lib/openFiles";
import type { PickedFile } from "../lib/readInput";
import { Session, type Loaded } from "../lib/session";
import { serve, type Envelope, type Message, type Request } from "./protocol";

interface Waiting {
  request: Request;
  progress?: Progress;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

/** The part of a Worker the client uses; a stand-in can take its place in tests. */
export interface WorkerLike {
  postMessage(message: Envelope): void;
  onmessage: ((event: { data: Message }) => void) | null;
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
  /** Takes the requests in place of a worker. */
  private local: ((envelope: Envelope) => void) | null = null;
  private answered = false;
  private next = 1;
  private closings = 0;
  private waiting = new Map<number, Waiting>();

  constructor(start: () => WorkerLike = startWorker) {
    try {
      this.worker = start();
    } catch (error) {
      console.warn("No worker could be started; the analysis runs on the page:", error);
      this.local = this.onPage();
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

  private onPage(): (envelope: Envelope) => void {
    return serve(new Session(), (message) => this.settle(message));
  }

  private settle(message: Message): void {
    const waiting = this.waiting.get(message.id);
    if (!waiting) return;
    if ("done" in message) {
      waiting.progress?.(message.done, message.total);
      return;
    }
    this.waiting.delete(message.id);
    if (message.ok) waiting.resolve(message.result);
    else waiting.reject(new Error(message.error));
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
    const local = (this.local = this.onPage());
    const asked = [...this.waiting.entries()].sort(([a], [b]) => a - b);
    for (const [id, waiting] of asked) local({ id, request: waiting.request });
  }

  private ask<T>(request: Request, progress?: Progress): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = this.next++;
      this.waiting.set(id, { request, progress, resolve: resolve as (value: unknown) => void, reject });
      if (this.local) this.local({ id, request });
      else this.worker?.postMessage({ id, request });
    });
  }

  /** Reads the files; with `append` they join the ones already open. Gives null when they were closed before they were read. */
  async open(files: PickedFile[], append: boolean, progress?: Progress): Promise<Loaded | null> {
    const before = this.closings;
    const loaded = await this.ask<Loaded>({ kind: "open", files, append }, progress);
    return this.closings === before ? loaded : null;
  }

  /** Lets go of all files, also of those that are still being read, so that their memory is free. */
  close(): Promise<void> {
    this.closings++;
    return this.ask({ kind: "close" });
  }

  analyze(legId: string, options: AnalysisOptions): Promise<LegAnalysis> {
    return this.ask({ kind: "analyze", legId, options });
  }

  convergence(legId: string, estimator: EstimatorName, options: AnalysisOptions): Promise<ConvergencePoint[]> {
    return this.ask({ kind: "convergence", legId, estimator, options });
  }
}
