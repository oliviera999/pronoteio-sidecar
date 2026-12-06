/**
 * Health of the sidecar (P8, 0.9.0).
 * - GET /health/public, unsigned: { ok, version } only, for the deployment checks (tools/cpanel-update.sh, cron).
 * - GET /health, signed (same signature as every route): the full report below, without any personal data.
 *   Unsigned, it answers like /health/public (older update scripts call it); a wrong signature is refused.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { checkSignature, proxyStats, securityStats } from "./auth.js";
import { readCache } from "./cache.js";
import { config } from "./config.js";
import { jobStats } from "./jobs.js";
import { lockState } from "./lock.js";
import { exclusiveStats } from "./pronote/exclusive.js";
import { isValidated, validatedVersions, writability } from "./pronote/formats.js";
import { limiterOptions, limiterStats } from "./pronote/limiter.js";
import { sessionStats } from "./session.js";
import { stateStore } from "./state.js";
import { timeInfo } from "./time.js";
import { webLoginGuard } from "./webLoginGuard.js";
import { COMMIT, SIDECAR_VERSION, STARTED_AT } from "./version.js";

/** Routes of the sidecar announced by GET /health (0.17.0; 0.19.0: reports/past-comments, capture_missing until captured). */
export const SERVED_ROUTES = ["reports/periods", "reports/grid", "reports/positioning", "reports/past-comments"] as const;

/** Public view: ok, version and short commit (the update script tells the new code from the old one with it). */
export const publicHealth = () => ({ ok: true, version: SIDECAR_VERSION, commit: COMMIT ? COMMIT.slice(0, 7) : "" });

/** 0.20.0: writes allowed on the version seen, and why ({} before the first session). */
const writeState = (version: string | null): Record<string, unknown> => {
  if (!version) return {};
  const state = writability(version);
  return { writable: state.writable, writeReason: state.reason, ...(state.base ? { base: state.base } : {}) };
};

export const fullHealth = (now = Date.now()) => {
  const state = stateStore.state;
  const queue = limiterStats();
  const options = limiterOptions();
  const lock = lockState();
  return {
    ok: lock.primary,
    version: SIDECAR_VERSION,
    commit: COMMIT,
    node: process.versions.node,
    startedAt: new Date(STARTED_AT).toISOString(),
    uptimeSeconds: Math.round((now - STARTED_AT) / 1000),
    starts: state.starts,
    process: { pid: process.pid, primary: lock.primary, holder: lock.holder, lockFile: lock.file ? "set" : "off", conflicts: lock.conflicts },
    time: timeInfo(now),
    writeMode: config.writeMode,
    // 0.17.0 (contract N, 6.1): routes added for the chantier olutionsuivi 0.3.0, so that local_pronoteio knows them.
    routes: [...SERVED_ROUTES],
    session: { ...sessionStats(now), reconnects: state.reconnects },
    // 0.15.0: guard of the web logins (webLoginGuard.ts): accounts in back-off, failed web logins of the last 10 minutes.
    webLogin: webLoginGuard.stats(),
    queue: {
      size: queue.queued,
      averageWaitMs: queue.averageWaitMs,
      tokens: Math.floor(queue.tokens * 10) / 10,
      lastMinute: queue.lastMinute,
      served: state.limiter.served + queue.served,
      refused: state.limiter.refused + queue.refused,
      limits: { perMinute: options.ratePerMinute, burst: options.burst, minSpacingMs: options.minSpacingMs, maxWaitSeconds: options.maxWaitMs / 1000 },
    },
    cache: readCache.stats(),
    jobs: jobStats(),
    proxy: proxyStats(now),
    pronote: {
      pronoteversion: state.pronote.version,
      validated: state.pronote.version ? isValidated(state.pronote.version) : null,
      validatedVersions: validatedVersions(),
      // 0.20.0: writes allowed on this version, and why (validated, corrective, allowed, unvalidated, drift, strict).
      ...writeState(state.pronote.version),
      seenAt: state.pronote.seenAt,
      // 0.16.4: exclusive mode of the server, as the last answers said it (writes are cancelled while it is true).
      exclusiveMode: exclusiveStats(),
    },
    security: {
      secrets: config.secrets.length,
      windowSeconds: config.maxSkew,
      nonceRequired: config.requireNonce,
      allowedIps: config.allowedIps.length,
      trustProxy: config.trustProxy,
      ...securityStats,
    },
    errors: [...state.errors].reverse(),
  };
};

const signed = (request: FastifyRequest): boolean =>
  request.headers["x-pronoteio-signature"] !== undefined || request.headers["x-pronoteio-timestamp"] !== undefined;

export const registerHealth = (app: FastifyInstance): void => {
  app.get("/health/public", async () => publicHealth());
  app.get("/health", async (request) => {
    if (!signed(request)) return publicHealth();
    checkSignature(request);
    return fullHealth();
  });
};
