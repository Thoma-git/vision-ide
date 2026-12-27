// @ts-check
/** Tell a running server that something under runtime/ changed, which it doesn't watch. */
import { apiRequest, liveServer } from './server/runtime.js';

/** @param {string} visionDir @param {Record<string, unknown>} [body] @returns {Promise<void>} */
export async function touchServer(visionDir, body = {}) {
  try {
    const info = await liveServer(visionDir);
    if (info) await apiRequest(info, 'POST', '/api/agent/changed', { body });
  } catch {
    // the page catches up when it next loads
  }
}
