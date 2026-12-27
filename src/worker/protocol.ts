import type { AnalysisOptions } from "../lib/analysis";
import type { EstimatorName } from "../lib/convergence";
import { reasonOf } from "../lib/memory";
import type { Progress } from "../lib/openFiles";
import type { PickedFile } from "../lib/readInput";
import type { Session } from "../lib/session";

export type Request =
  | { kind: "open"; files: PickedFile[]; append: boolean }
  | { kind: "close" }
  | { kind: "analyze"; legId: string; options: AnalysisOptions }
  | { kind: "convergence"; legId: string; estimator: EstimatorName; options: AnalysisOptions };

export interface Envelope {
  id: number;
  request: Request;
}

export type Reply = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

/** How far the files of a request are read, in bytes; comes any number of times before its reply. */
export interface Report {
  id: number;
  done: number;
  total: number;
}

export type Message = Reply | Report;

function carryOut(session: Session, request: Request, progress?: Progress): unknown {
  switch (request.kind) {
    case "open":
      return session.open(request.files, request.append, progress);
    case "close":
      return session.close();
    case "analyze":
      return session.analyze(request.legId, request.options);
    case "convergence":
      return session.convergence(request.legId, request.estimator, request.options);
  }
}

/** Carries out one request of the page. A failure comes back as a reply with the message, never as silence. */
export async function answer(session: Session, { id, request }: Envelope, progress?: Progress): Promise<Reply> {
  try {
    return { id, ok: true, result: await carryOut(session, request, progress) };
  } catch (error) {
    return { id, ok: false, error: reasonOf(error) };
  }
}

/**
 * Answers the requests of the page through `post`, one after the other: the reading of files waits
 * for the disk in between, and no other request may see a session that is half open.
 */
export function serve(session: Session, post: (message: Message) => void): (envelope: Envelope) => void {
  let last: Promise<void> = Promise.resolve();
  return (envelope) => {
    const { id } = envelope;
    last = last.then(async () => {
      const reply = await answer(session, envelope, (done, total) => post({ id, done, total }));
      try {
        post(reply);
      } catch (error) {
        // A result is copied on its way to the page, and there may be no memory for the copy. The reason is short.
        post({ id, ok: false, error: reasonOf(error) });
      }
    });
  };
}
