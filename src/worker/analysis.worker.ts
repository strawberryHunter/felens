import { Session } from "../lib/session";
import { answer, type Envelope } from "./protocol";

// The estimators run here, off the page, so the page stays responsive on long runs.
const scope = self as unknown as { onmessage: ((event: MessageEvent<Envelope>) => void) | null; postMessage(message: unknown): void };
const session = new Session();
scope.onmessage = (event) => scope.postMessage(answer(session, event.data));
