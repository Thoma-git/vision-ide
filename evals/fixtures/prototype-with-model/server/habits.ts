import { db } from './db';

const today = () => new Date().toISOString().slice(0, 10);

export function listHabits() {
  return db.prepare('SELECT id, name, EXISTS (SELECT 1 FROM ticks WHERE habit_id = habits.id AND day = ?) AS doneToday FROM habits').all(today());
}

export function addHabit(name: string) {
  return db.prepare('INSERT INTO habits (name) VALUES (?)').run(name).lastInsertRowid;
}

export function tick(id: number) {
  db.prepare('INSERT OR IGNORE INTO ticks (habit_id, day) VALUES (?, ?)').run(id, today());
}
