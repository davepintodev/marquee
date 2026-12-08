import { afterEach } from "vitest";

// A tab's stored choices must not leak from one test into the next.
afterEach(() => globalThis.sessionStorage?.clear());
