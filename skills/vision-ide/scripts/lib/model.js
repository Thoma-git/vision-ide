// @ts-check
/** The shared graph model (assets/shared/), with everything the files and runtime/ add to it. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { makeModel } from '../../assets/shared/graph.js';
import { RUNTIME_DIR } from './lock.js';
import { nodeTypes } from './node-types.js';

/** @typedef {import('./index.js').ProjectIndex} ProjectIndex */
/** @typedef {Record<string, { stage: string, at: string }>} Exec  the leaves the agent is on now */

export const EXEC_FILE = `${RUNTIME_DIR}/exec.json`;

/** @template T @param {string} visionDir @param {string} file @param {T} fallback @returns {T} */
export function readRuntime(visionDir, file, fallback) {
  try {
    return JSON.parse(readFileSync(join(visionDir, ...file.split('/')), 'utf8'));
  } catch {
    return fallback;
  }
}

/** @param {string} visionDir @param {string} file @param {unknown} value */
export function writeRuntime(visionDir, file, value) {
  const path = join(visionDir, ...file.split('/'));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.${process.pid}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${path}.${process.pid}.tmp`, path);
}

/** @param {string} visionDir @returns {Exec} */
export const readExec = (visionDir) => readRuntime(visionDir, EXEC_FILE, {});

/** @param {ProjectIndex} index */
export const chaptersOf = (index) => /** @type {import('../../assets/shared/graph.js').Chapter[]} */ (/** @type {unknown} */ (index.chapters.map((c) => c.data)));

/** @param {ProjectIndex} index */
export function loadModel(index) {
  const running = Object.fromEntries(Object.keys(readExec(index.visionDir)).map((id) => [id, /** @type {const} */ ('in-progress')]));
  return makeModel(index.nodes.values(), index.records.values(), running, { types: nodeTypes(index), chapters: chaptersOf(index) });
}
