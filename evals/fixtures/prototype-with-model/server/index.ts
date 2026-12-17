import express from 'express';
import { addHabit, listHabits, tick } from './habits';

const app = express();
app.use(express.json());
app.get('/api/habits', (_req, res) => res.json(listHabits()));
app.post('/api/habits', (req, res) => res.status(201).json({ id: addHabit(String(req.body.name)) }));
app.post('/api/habits/:id/tick', (req, res) => {
  tick(Number(req.params.id));
  res.sendStatus(204);
});
app.listen(3001);
