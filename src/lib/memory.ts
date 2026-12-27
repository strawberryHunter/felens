function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** True for the failure a browser reports when an array does not fit into the memory it may use (each has its own words for it). */
export function isOutOfMemory(error: unknown): boolean {
  return /allocation failed|out of memory|invalid (typed )?array length/i.test(messageOf(error));
}

/** The reason of a failure, in words for the page. */
export function reasonOf(error: unknown): string {
  const message = messageOf(error);
  return isOutOfMemory(error) ? `The browser ran out of memory (${message}). Open fewer files at once, for example one leg at a time.` : message;
}
