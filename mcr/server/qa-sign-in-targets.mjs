import { buildEnvironments } from "./environment-services.mjs";
import { buildServices } from "./services.mjs";
import { createSignInRequest, signInOnce } from "./qa-sign-in.mjs";

const ENVIRONMENTS = new Set(["local-native", "local-docker", "dev", "stage"]);

export function resolveTargets(config) {
  const targets = new Map();
  if (!config) return targets;
  const environments = buildEnvironments(config, buildServices(config));
  for (const environment of environments) {
    if (!ENVIRONMENTS.has(environment.id)) continue;
    const admin = environment.services?.find((service) => service.id === "admin");
    if (!admin || admin.configured === false || typeof admin.url !== "string" || !admin.url) continue;
    let origin;
    try { origin = new URL(admin.url).origin; } catch { continue; }
    let connectOrigin = origin;
    if (typeof admin.probe === "string" && admin.probe) {
      try { connectOrigin = new URL(admin.probe).origin; } catch { /* retain browser origin */ }
    }
    targets.set(environment.id, {
      origin,
      connectOrigin,
      hostHeader: admin.probeHost ?? null,
    });
  }
  return targets;
}

export function createSignIn({ targets = new Map(), request = null, now = null, wait = undefined } = {}) {
  const targetValues = targets instanceof Map ? [...targets.values()] : [];
  const allowedOrigins = new Set(
    targetValues.flatMap(({ origin, connectOrigin }) => [origin, connectOrigin].filter(Boolean)),
  );
  const readNow = typeof now === "function" ? now : Date.now;
  const sendRequest = typeof request === "function" ? request : createSignInRequest({ allowedOrigins });

  return async function signIn({ target, username, password, wait: callWait } = {}) {
    const effectiveWait = callWait ?? wait;
    return signInOnce({
      origin: target?.origin,
      connectOrigin: target?.connectOrigin ?? target?.origin,
      hostHeader: target?.hostHeader ?? null,
      username,
      password,
      request: sendRequest,
      allowedOrigins,
      now: readNow,
      ...(effectiveWait ? { wait: effectiveWait } : {}),
    });
  };
}
