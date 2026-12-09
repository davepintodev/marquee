// The server's own sentence when it sent one; otherwise the screen's, which names what failed and what to do next.
export const failed = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : fallback;
