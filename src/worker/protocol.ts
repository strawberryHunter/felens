import type { AnalysisOptions, SourceFile } from "../lib/analysis";
import type { EstimatorName } from "../lib/convergence";
import type { Session } from "../lib/session";

export type Request =
  | { kind: "load"; files: SourceFile[]; append: boolean }
  | { kind: "analyze"; legId: string; options: AnalysisOptions }
  | { kind: "convergence"; legId: string; estimator: EstimatorName; options: AnalysisOptions };

export interface Envelope {
  id: number;
  request: Request;
}

export type Reply = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

/** Carries out one request of the page. A failure comes back as a reply with the message, never as silence. */
export function answer(session: Session, { id, request }: Envelope): Reply {
  try {
    const result =
      request.kind === "load"
        ? session.load(request.files, request.append)
        : request.kind === "analyze"
          ? session.analyze(request.legId, request.options)
          : session.convergence(request.legId, request.estimator, request.options);
    return { id, ok: true, result };
  } catch (error) {
    return { id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
