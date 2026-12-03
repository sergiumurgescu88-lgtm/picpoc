import { Router } from 'express';
import fs from 'fs';
import path from 'path';

const router = Router();

router.get('/backtest-results', (req, res) => {
  try {
    const filePath = path.join(process.cwd(), 'server/data/backtest-results.json');
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    res.json(data);
  } catch (error) {
    console.error('[Backtest API] Error loading results:', error);
    res.status(500).json({ error: 'Failed to load backtest results' });
  }
});

export function createBacktestRouter(): Router {
  return router;
}
