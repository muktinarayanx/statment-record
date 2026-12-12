import express from 'express';
import multer from 'multer';
import path from 'node:path';

export function createSettingsRouter(store) {
  const router = express.Router();

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, store.uploadDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.png';
      const safeKind = ['logo', 'signature', 'stamp'].includes(req.params.kind) ? req.params.kind : 'asset';
      cb(null, `${safeKind}_${Date.now()}${ext}`);
    }
  });

  const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (/^image\/(png|jpe?g|webp|gif)$/i.test(file.mimetype)) {
        cb(null, true);
      } else {
        cb(new Error('Only PNG, JPG, or WebP image files are supported for PDF embedding.'));
      }
    }
  });

  router.get('/', async (_req, res) => {
    const settings = await store.getSettings();
    res.json({ settings });
  });

  router.put('/', async (req, res) => {
    const settings = await store.updateSettings(req.body || {});
    res.json({ settings });
  });

  router.post('/upload/:kind', upload.single('file'), async (req, res) => {
    const kind = req.params.kind;
    if (!['logo', 'signature', 'stamp'].includes(kind)) {
      return res.status(400).json({ error: 'Invalid asset kind.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No image file uploaded.' });
    }
    await store.saveAsset(kind, req.file.path);
    res.json({ uploaded: true, kind, path: req.file.path });
  });

  router.delete('/upload/:kind', async (req, res) => {
    const kind = req.params.kind;
    if (!['logo', 'signature', 'stamp'].includes(kind)) {
      return res.status(400).json({ error: 'Invalid asset kind.' });
    }
    await store.removeAsset(kind);
    res.json({ removed: true, kind });
  });

  router.get('/asset/:kind', async (req, res) => {
    const kind = req.params.kind;
    if (!['logo', 'signature', 'stamp'].includes(kind)) {
      return res.status(404).end();
    }
    const filePath = await store.getAssetPath(kind);
    if (!filePath) return res.status(404).end();
    res.sendFile(filePath);
  });

  router.get('/backup/export', async (_req, res) => {
    const payload = await store.exportBackup();
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="party_ledger_backup_${stamp}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  });

  router.post('/backup/restore', async (req, res) => {
    const result = await store.restoreBackup(req.body);
    res.json(result);
  });

  return router;
}
