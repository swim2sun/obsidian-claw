/**
 * Simple logger for the Claw plugin.
 *
 * All messages are prefixed with [Claw] for easy filtering in devtools.
 * Debug messages are only shown when localStorage.debug includes "claw".
 */

const PREFIX = "[Claw]";

function isDebugEnabled(): boolean {
  try {
    const debug = localStorage.getItem("debug") || "";
    return debug.includes("claw");
  } catch {
    return false;
  }
}

export const logger = {
  /** Info — key lifecycle events (init, migration, start/stop). Always shown. */
  info: (...args: unknown[]) => {
    console.info(PREFIX, ...args);
  },

  /** Warn — potential issues that don't prevent operation. Always shown. */
  warn: (...args: unknown[]) => {
    console.warn(PREFIX, ...args);
  },

  /** Error — actual failures. Always shown. */
  error: (...args: unknown[]) => {
    console.error(PREFIX, ...args);
  },

  /** Debug — verbose operational details. Only shown when debug is enabled.
   *  Enable in devtools: localStorage.setItem("debug", "claw")
   */
  debug: (...args: unknown[]) => {
    if (isDebugEnabled()) {
      console.debug(PREFIX, ...args);
    }
  },
};
