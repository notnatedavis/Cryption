//   js/app/log.js
//   Structured console logging helpers with a single DEBUG toggle.
//
//   logError / logWarn always emit — they surface real problems.
//   logDebug / logTrace emit only when DEBUG is true — they trace normal
//   flow and are noisy in production.
//
//   Every message is prefixed with `[scope]` and a `+Nms` timestamp (since
//   page boot) so events from different modules can be correlated.
//
//   logDebug uses console.log (not console.debug) so messages are visible
//   at Chrome devtools' default log level — console.debug is filtered out
//   unless the "Verbose" level is explicitly enabled.

export const DEBUG = true;

const BOOT = performance.now();
const stamp = () => `+${(performance.now() - BOOT).toFixed(0)}ms`;

export function logError(scope, ...args) {
  console.error(`[${scope}] ${stamp()}`, ...args);
}

export function logWarn(scope, ...args) {
  console.warn(`[${scope}] ${stamp()}`, ...args);
}

export function logDebug(scope, ...args) {
  if (DEBUG) console.log(`[${scope}] ${stamp()}`, ...args);
}

/**
 * Emit `args` with a full stack trace attached. Use for events where the
 * origin matters more than the payload (e.g. every state invalidation)
 */
export function logTrace(scope, ...args) {
  if (DEBUG) console.trace(`[${scope}] ${stamp()}`, ...args);
}