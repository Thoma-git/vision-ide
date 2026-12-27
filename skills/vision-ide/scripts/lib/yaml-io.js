// @ts-check
/**
 * Reading and writing .vision-ide/ files in their canonical form (G11; design §4.3).
 *
 * Canonical form, so that `patch` produces small, stable diffs:
 * - keys in schema order; keys the schema doesn't know (e.g. `x-…`) follow, unchanged
 *   and in their original order (validate decides whether they're allowed);
 * - null, empty strings, empty lists and empty maps are omitted;
 * - collections marked `style: 'flow'` in the schema are written on one line
 *   (`[a, b]`, `{to: x, kind: uses}`); lines are never wrapped;
 * - LF line endings; the body follows the closing `---` after one blank line, without
 *   leading or trailing blank lines, and the file ends with exactly one newline.
 *
 * Comments inside frontmatter are not preserved: only `patch` writes these files.
 */
import YAML_UNTYPED from '../../assets/vendor/yaml/index.js';

/**
 * The parts of the vendored yaml library we use, typed by hand: TypeScript can't infer
 * useful types from its JS, and its own .d.ts files don't fit the ES-module build.
 * @typedef {{ message: string, linePos?: { line: number, col: number }[] }} YamlError
 * @typedef {{ errors: YamlError[], contents: unknown, toJS(): unknown, toString(options?: object): string }} YamlDocument
 * @typedef {{ flow?: boolean, items: unknown[] }} YamlSeq
 * @typedef {{ key: unknown, value: unknown }} YamlPair
 * @typedef {{ flow?: boolean, items: YamlPair[] }} YamlMap
 * @typedef {object} YamlLib
 * @property {(text: string, options?: object) => YamlDocument} parseDocument
 * @property {new (value: unknown, options?: object) => YamlDocument} Document
 * @property {(node: unknown) => node is YamlSeq} isSeq
 * @property {(node: unknown) => node is YamlMap} isMap
 * @property {(node: unknown) => node is { value: unknown }} isScalar
 */
const YAML = /** @type {YamlLib} */ (/** @type {unknown} */ (YAML_UNTYPED));

/** @typedef {import('./schema.js').FieldSpec} FieldSpec */
/** @typedef {import('./schema.js').RecordSchema} RecordSchema */
/** @typedef {Record<string, unknown>} Data */

/** A file that can't be read as a .vision-ide/ document. */
export class FormatError extends Error {
  /**
   * @param {string} message
   * @param {{ file?: string, line?: number }} [where]
   */
  constructor(message, { file, line } = {}) {
    // "a.md:3: …" with a file; "line 3: …" without one (the caller reports the file).
    const at = file ? [file, line].filter((x) => x !== undefined).join(':') : line !== undefined ? `line ${line}` : '';
    super(at ? `${at}: ${message}` : message);
    this.name = 'FormatError';
    this.file = file;
    this.line = line;
  }
}

const STRINGIFY_OPTIONS = Object.freeze({ lineWidth: 0, minContentWidth: 0, flowCollectionPadding: false });

/** @param {string} text @returns {string} */
export function normalizeNewlines(text) {
  return text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
}

/**
 * Markdown body in canonical form: LF endings, no leading or trailing blank lines, no
 * trailing newline (the serializer adds it). Lines inside are left alone.
 * @param {string} body
 * @returns {string}
 */
export function normalizeBody(body) {
  return normalizeNewlines(body).replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');
}

/**
 * Split a markdown file into its frontmatter text and body.
 * @param {string} text
 * @param {string} [file] for error messages
 * @returns {{ yaml: string, body: string }}
 */
export function splitFrontmatter(text, file) {
  const lines = normalizeNewlines(text).split('\n');
  if (lines[0] !== '---') throw new FormatError('missing frontmatter: the file must start with a "---" line', { file, line: 1 });
  const end = lines.indexOf('---', 1);
  if (end === -1) throw new FormatError('unterminated frontmatter: no closing "---" line', { file, line: 1 });
  return { yaml: lines.slice(1, end).join('\n'), body: lines.slice(end + 1).join('\n') };
}

/**
 * Parse YAML text holding any value (a list, a map, a scalar); null when it is empty.
 * @param {string} yamlText
 * @param {{ file?: string, lineOffset?: number }} [where]
 * @returns {unknown}
 */
export function parseYamlValue(yamlText, { file, lineOffset = 0 } = {}) {
  const doc = YAML.parseDocument(yamlText, { version: '1.2', uniqueKeys: true, prettyErrors: true });
  if (doc.errors.length > 0) {
    const err = doc.errors[0];
    const line = err.linePos?.[0]?.line;
    throw new FormatError(`invalid YAML: ${err.message.split('\n')[0].replace(/ at line \d+, column \d+:?$/, '')}`, { file, line: line === undefined ? undefined : line + lineOffset });
  }
  return doc.toJS() ?? null;
}

/**
 * Parse YAML text that must hold a map (or nothing).
 * @param {string} yamlText
 * @param {{ file?: string, lineOffset?: number }} [where]
 * @returns {Data}
 */
export function parseYamlMap(yamlText, { file, lineOffset = 0 } = {}) {
  const value = parseYamlValue(yamlText, { file, lineOffset });
  if (value === null || value === undefined) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new FormatError('the YAML must be a map of keys to values', { file, line: 1 + lineOffset });
  }
  return /** @type {Data} */ (value);
}

/**
 * Parse a markdown file with frontmatter.
 * @param {string} text
 * @param {string} [file] for error messages
 * @returns {{ data: Data, body: string }} body in canonical form
 */
export function parseFrontmatterDoc(text, file) {
  const { yaml, body } = splitFrontmatter(text, file);
  return { data: parseYamlMap(yaml, { file, lineOffset: 1 }), body: normalizeBody(body) };
}

/**
 * Serialize a markdown file with frontmatter in canonical form.
 * @param {Data} data
 * @param {string} body
 * @param {RecordSchema} schema
 * @returns {string}
 */
export function serializeFrontmatterDoc(data, body, schema) {
  const b = normalizeBody(body ?? '');
  return `---\n${serializeYamlMap(data, schema)}---\n${b ? `\n${b}\n` : ''}`;
}

/**
 * Serialize a map as canonical YAML (no document markers). Returns '' for an empty map.
 * @param {Data} data
 * @param {RecordSchema} schema
 * @returns {string}
 */
export function serializeYamlMap(data, schema) {
  /** @type {FieldSpec} */
  const rootSpec = { type: 'map', style: 'block', fields: schema.fields };
  const ordered = canonicalize(data, rootSpec);
  if (ordered === undefined) return '';
  const doc = new YAML.Document(ordered, { version: '1.2' });
  applyStyle(doc.contents, rootSpec);
  return doc.toString(STRINGIFY_OPTIONS);
}

/** Parse a plain YAML file (workflows, toolbox). */
export const parseYamlFile = parseYamlMap;

/**
 * @param {Data} data
 * @param {RecordSchema} schema
 * @returns {string}
 */
export function serializeYamlFile(data, schema) {
  return serializeYamlMap(data, schema);
}

// ---- canonicalization ------------------------------------------------------------------

/** @param {unknown} v @returns {v is Data} */
function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * For a union spec, the member that fits a value (maps → the map member).
 * @param {FieldSpec | undefined} spec
 * @param {boolean} isMap
 * @returns {FieldSpec | undefined}
 */
function resolveUnion(spec, isMap) {
  if (spec?.type !== 'union') return spec;
  return spec.anyOf?.find((m) => (m.type === 'map') === isMap);
}

/**
 * Reorder keys by the schema and drop empty values, recursively.
 * @param {unknown} value
 * @param {FieldSpec | undefined} spec
 * @returns {unknown} undefined when the value is empty
 */
function canonicalize(value, spec) {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') return value === '' ? undefined : value;
  if (Array.isArray(value)) {
    const items = value
      .map((item) => canonicalize(item, resolveUnion(spec?.of, isPlainObject(item))))
      .filter((item) => item !== undefined);
    return items.length > 0 ? items : undefined;
  }
  if (isPlainObject(value)) {
    const s = resolveUnion(spec, true);
    const known = s?.fields ? Object.keys(s.fields).filter((k) => k in value) : [];
    const rest = Object.keys(value).filter((k) => !known.includes(k));
    /** @type {Data} */
    const out = {};
    for (const key of [...known, ...rest]) {
      const v = canonicalize(value[key], s?.fields?.[key]);
      if (v !== undefined) out[key] = v;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  return value;
}

/**
 * Set flow/block style on the YAML nodes according to the schema.
 * @param {unknown} node a yaml library node
 * @param {FieldSpec | undefined} spec
 */
function applyStyle(node, spec) {
  if (!spec) return;
  if (YAML.isSeq(node)) {
    node.flow = spec.style === 'flow';
    for (const item of node.items) applyStyle(item, resolveUnion(spec.of, YAML.isMap(item)));
  } else if (YAML.isMap(node)) {
    const s = resolveUnion(spec, true);
    if (!s) return;
    node.flow = s.style === 'flow';
    for (const pair of node.items) {
      const key = YAML.isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
      applyStyle(pair.value, s.fields?.[key]);
    }
  }
}
