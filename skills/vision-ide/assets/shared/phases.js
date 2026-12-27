// @ts-check
/** The phases of the first scan, in order (VISION §19 H1): the page ticks them off. */
export const PHASES = Object.freeze([
  { id: 'facts', title: 'Collecting the facts' },
  { id: 'map', title: 'Drawing the system map' },
  { id: 'work', title: 'Sketching the work graph' },
  { id: 'issues', title: 'Collecting open issues' },
  { id: 'research', title: 'Researching good practice' },
]);
