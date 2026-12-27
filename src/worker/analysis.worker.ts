import { Session } from "../lib/session";
import { serve, type Envelope, type Message } from "./protocol";

// The files are read and the estimators run here, off the page, so the page stays responsive on long runs.
const scope = self as unknown as { onmessage: ((event: MessageEvent<Envelope>) => void) | null; postMessage(message: Message): void };
const ask = serve(new Session(), (message) => scope.postMessage(message));
scope.onmessage = (event) => ask(event.data);
