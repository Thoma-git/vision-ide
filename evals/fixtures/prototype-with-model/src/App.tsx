import { useEffect, useState } from 'react';

type Habit = { id: number; name: string; doneToday: boolean };

export function App() {
  const [habits, setHabits] = useState<Habit[]>([]);
  useEffect(() => {
    fetch('/api/habits').then((r) => r.json()).then(setHabits);
  }, []);
  const tick = async (id: number) => {
    await fetch(`/api/habits/${id}/tick`, { method: 'POST' });
    setHabits((hs) => hs.map((h) => (h.id === id ? { ...h, doneToday: true } : h)));
  };
  return (
    <main>
      <h1>Today</h1>
      <ul>
        {habits.map((h) => (
          <li key={h.id}>
            <button onClick={() => tick(h.id)} disabled={h.doneToday}>{h.name}</button>
          </li>
        ))}
      </ul>
    </main>
  );
}
