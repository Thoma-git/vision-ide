// @ts-check
/**
 * References between files. A reference is any value in a field whose schema `format` is
 * an id (node-id, decision-id, …), except the file's own `id`. That is the same set
 * validate checks for `dangling-ref`. patch uses it to refuse a delete while something
 * still points at the target, or to remove those references with `cascade` (design §5.2).
 */

/** @typedef {import('./schema.js').FieldSpec} FieldSpec */
/** @typedef {import('./schema.js').RecordSchema} RecordSchema */
/** @typedef {{ path: string, id: string }} Ref  path like `edges[0].to` */

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {RecordSchema} schema */
const topFields = (schema) => Object.entries(schema.fields).filter(([key]) => key !== 'id');

/**
 * @param {Record<string, unknown>} data
 * @param {RecordSchema} schema
 * @returns {Ref[]}
 */
export function findRefs(data, schema) {
  /** @type {Ref[]} */
  const out = [];
  /** @param {unknown} value @param {FieldSpec} spec @param {string} path */
  const visit = (value, spec, path) => {
    if (spec.format) {
      if (typeof value === 'string') out.push({ path, id: value });
    } else if (spec.type === 'list' && spec.of && Array.isArray(value)) {
      const of = spec.of;
      value.forEach((item, i) => visit(item, of, `${path}[${i}]`));
    } else if (spec.type === 'map' && spec.fields && isMap(value)) {
      for (const [key, s] of Object.entries(spec.fields)) if (key in value) visit(value[key], s, `${path}.${key}`);
    } else if (spec.type === 'union' && spec.anyOf) {
      for (const s of spec.anyOf) visit(value, s, path);
    }
  };
  for (const [key, spec] of topFields(schema)) if (key in data) visit(data[key], spec, key);
  return out;
}

/**
 * Remove every reference for which `drop(id)` is true, in place:
 * - an id in a list is taken out of the list (`touches`, `decisions`, …);
 * - an id inside a list item takes the whole item with it (an edge without its `to`);
 * - any other field holding the id is removed (`question.node`, `revisit.node_done`).
 * @param {Record<string, unknown>} data
 * @param {RecordSchema} schema
 * @param {(id: string) => boolean} drop
 * @returns {number} how many references were removed
 */
export function removeRefs(data, schema, drop) {
  let removed = 0;
  /**
   * @param {unknown} value @param {FieldSpec} spec @param {boolean} inList
   * @returns {boolean} true when the value must go from its container
   */
  const visit = (value, spec, inList) => {
    if (spec.format) {
      if (typeof value === 'string' && drop(value)) {
        removed++;
        return true;
      }
      return false;
    }
    if (spec.type === 'list' && spec.of && Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) if (visit(value[i], spec.of, true)) value.splice(i, 1);
      return false;
    }
    if (spec.type === 'map' && spec.fields && isMap(value)) {
      let gone = false;
      for (const [key, s] of Object.entries(spec.fields)) {
        if (!(key in value) || !visit(value[key], s, false)) continue;
        if (inList) gone = true;
        else delete value[key];
      }
      return gone;
    }
    if (spec.type === 'union' && spec.anyOf) return spec.anyOf.some((s) => visit(value, s, inList));
    return false;
  };
  for (const [key, spec] of topFields(schema)) if (key in data && visit(data[key], spec, false)) delete data[key];
  return removed;
}
