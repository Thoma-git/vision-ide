// @ts-check
/**
 * The profile's four choices that calibrate everything else (design §4.4), in the user's
 * words, for the start form and the Project view. A test keeps the values the same as the
 * schema's.
 */

/** @typedef {{ field: string, label: string, question: string, options: [string, string][] }} Choice */

/** @type {readonly Choice[]} */
export const CHOICES = Object.freeze([
  { field: 'ambition', label: 'Ambition', question: 'How far should it go?', options: [
    ['throwaway', 'A throwaway'], ['prototype', 'A prototype'], ['personal-tool', 'A tool for myself'], ['product', 'A product'], ['production', 'Production grade'],
  ] },
  { field: 'lifespan', label: 'Lifespan', question: 'How long should it live?', options: [['days', 'Days'], ['months', 'Months'], ['years', 'Years']] },
  { field: 'audience', label: 'Audience', question: 'Who is it for?', options: [['me', 'Me'], ['team', 'My team'], ['public', 'Anyone']] },
  { field: 'data_sensitivity', label: 'Data', question: 'What data does it hold?', options: [
    ['none', 'Nothing sensitive'], ['personal', 'Personal data'], ['regulated', 'Regulated: payments, health…'],
  ] },
]);

/** How the start form's message begins; the page knows by it that the form was sent. */
export const START = 'What I want to build: ';

/**
 * The start form as a chat message, which the init workflow reads (references/init.md).
 * @param {string} what @param {Record<string, string | undefined>} picked  by field; missing: not sure
 */
export function startMessage(what, picked) {
  const chosen = CHOICES.filter((c) => picked[c.field]);
  return [
    `${START}${what.trim()}`,
    ...(chosen.length ? ['', ...chosen.map((c) => `- ${c.field}: ${picked[c.field]}`)] : []),
    ...(chosen.length < CHOICES.length ? ['', `Not sure about: ${CHOICES.filter((c) => !picked[c.field]).map((c) => c.field).join(', ')}. Please recommend.`] : []),
  ].join('\n');
}
