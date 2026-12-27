// @ts-check
/** The two signs that say who works: a person and a robot. */
import { svg } from './dom.js';

/** In a box of 16 by 16. */
export const WHO = Object.freeze({
  human: 'M8 1.6a3.1 3.1 0 1 1 0 6.2a3.1 3.1 0 0 1 0-6.2M2 14.4c0-3.2 2.6-5.2 6-5.2s6 2 6 5.2z',
  agent: 'M7.3 1h1.4v2.4H12a2 2 0 0 1 2 2V12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5.4a2 2 0 0 1 2-2h3.300zM5.700 6.700a1.300 1.300 0 1 0 0 2.600a1.300 1.300 0 0 0 0-2.600M10.300 6.700a1.300 1.300 0 1 0 0 2.600a1.300 1.300 0 0 0 0-2.600M5.500 10.800v1.200h5v-1.200z',
});

/** @param {'human' | 'agent'} who @param {number} [size] */
export const whoIcon = (who, size = 14) => svg('svg', { class: `who who-${who}`, viewBox: '0 0 16 16', width: String(size), height: String(size), role: 'img', 'aria-label': who === 'human' ? 'you' : 'agent' },
  svg('path', { d: WHO[who], 'fill-rule': 'evenodd' }));
