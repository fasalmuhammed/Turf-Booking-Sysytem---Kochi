import type { Request, Response } from 'express';
import { homeStats } from '../services/stats.js';
import { bookingJson } from './helpers.js';

export function dashboard(_req: Request, res: Response) {
  const s = homeStats();
  res.json({ ...s, upcoming: s.upcoming.map(bookingJson) });
}
