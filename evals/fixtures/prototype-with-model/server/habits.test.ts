import { expect, test } from 'vitest';
import { addHabit, listHabits, tick } from './habits';

test('a ticked habit is done today', () => {
  const id = Number(addHabit('Read'));
  tick(id);
  expect(listHabits()).toContainEqual({ id, name: 'Read', doneToday: 1 });
});
