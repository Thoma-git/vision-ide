// @ts-check
/**
 * The host agent's state as the server sees it: runtime/agent.json (design §6.3–6.4).
 *
 * Stored: `handled` (events up to this seq are acknowledged), `declared` (a status the
 * agent set with `say --status`), `banner` (a Notification hook fired). Counted live:
 * connected `listen` clients. The status shown in the page is derived, in this order:
 * - needs-you: a Notification hook fired (G19); cleared by the agent's next ack or say;
 * - offline:   no listener is connected, so nothing reaches the agent (the page queues);
 * - working:   waking events after `handled` (the wake line was printed, no ack yet), or
 *              the agent said `--status working`;
 * - waiting:   otherwise.
 * Only the server writes the file; `ack` writes it directly only when no server runs.
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUNTIME_DIR } from '../lock.js';

export const AGENT_FILE = `${RUNTIME_DIR}/agent.json`;

/** @typedef {'offline' | 'waiting' | 'working' | 'needs-you'} AgentStatus */
/**
 * @typedef {object} AgentSnapshot
 * @property {AgentStatus} status
 * @property {number} handled
 * @property {number} listeners
 * @property {'working' | 'waiting' | null} declared
 * @property {{ message: string, at: string } | null} banner
 * @property {string} updated
 */

/** @param {string} visionDir @returns {string} */
const agentFile = (visionDir) => join(visionDir, ...AGENT_FILE.split('/'));

/**
 * The stored agent state; defaults when there is none.
 * @param {string} visionDir
 * @returns {AgentSnapshot}
 */
export function readAgent(visionDir) {
  try {
    const a = JSON.parse(readFileSync(agentFile(visionDir), 'utf8'));
    return {
      status: a.status ?? 'offline',
      handled: Number.isInteger(a.handled) ? a.handled : 0,
      listeners: Number.isInteger(a.listeners) ? a.listeners : 0,
      declared: a.declared === 'working' || a.declared === 'waiting' ? a.declared : null,
      banner: a.banner ?? null,
      updated: String(a.updated ?? ''),
    };
  } catch {
    return { status: 'offline', handled: 0, listeners: 0, declared: null, banner: null, updated: '' };
  }
}

/** @param {string} visionDir @param {AgentSnapshot} snapshot */
export function writeAgent(visionDir, snapshot) {
  const path = agentFile(visionDir);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(snapshot, null, 2)}\n`);
  renameSync(tmp, path);
}

export class AgentState {
  /**
   * @param {string} visionDir
   * @param {number} lastWaking  seq of the newest waking event in the log
   */
  constructor(visionDir, lastWaking) {
    const stored = readAgent(visionDir);
    this.visionDir = visionDir;
    this.handled = stored.handled;
    /** @type {'working' | 'waiting' | null} */
    this.declared = stored.declared;
    /** @type {{ message: string, at: string } | null} */
    this.banner = null;
    this.listeners = 0;
    this.lastWaking = lastWaking;
    this.save();
  }

  /** @returns {AgentStatus} */
  get status() {
    if (this.banner) return 'needs-you';
    if (this.listeners === 0) return 'offline';
    if (this.lastWaking > this.handled || this.declared === 'working') return 'working';
    return 'waiting';
  }

  /** @returns {AgentSnapshot} */
  snapshot() {
    return { status: this.status, handled: this.handled, listeners: this.listeners, declared: this.declared, banner: this.banner, updated: new Date().toISOString() };
  }

  /** Best effort: a missing runtime/ folder (the project was removed) must not stop the server. */
  save() {
    try {
      writeAgent(this.visionDir, this.snapshot());
    } catch {
      // nothing to save into
    }
  }

  /** @param {number} seq */
  woke(seq) {
    this.lastWaking = Math.max(this.lastWaking, seq);
    this.save();
  }

  /** @param {number} seq */
  ack(seq) {
    this.handled = Math.max(this.handled, seq);
    this.declared = null;
    this.banner = null;
    this.save();
  }

  /** @param {'working' | 'waiting' | undefined} status */
  said(status) {
    if (status) this.declared = status;
    this.banner = null;
    this.save();
  }

  /** @param {string} message */
  notify(message) {
    this.banner = { message, at: new Date().toISOString() };
    this.save();
  }

  /** @param {1 | -1} delta */
  listener(delta) {
    this.listeners = Math.max(0, this.listeners + delta);
    this.save();
  }
}
