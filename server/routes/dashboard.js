import express from 'express';

export function createDashboardRouter(store) {
  const router = express.Router();

  router.get('/', async (_req, res) => {
    const data = await store.getDashboard();
    res.json(data);
  });

  return router;
}
