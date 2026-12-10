export const servers = {
  fake: process.env.MARQUEE_SMOKE_LISTEN ?? "127.0.0.1:18080",
  real: process.env.MARQUEE_SMOKE_REAL_LISTEN ?? "127.0.0.1:18081",
  locked: process.env.MARQUEE_SMOKE_LOCKED_LISTEN ?? "127.0.0.1:18082",
  torbox: process.env.MARQUEE_SMOKE_TORBOX_LISTEN ?? "127.0.0.1:18083",
  token: "e2e-token",
};
