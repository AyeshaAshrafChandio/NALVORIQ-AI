import express from 'express';
import rateLimit from 'express-rate-limit';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createAgentRouter } from './server/agent.ts';
import { apiErrorHandler } from './server/apiErrors.ts';
import { createAuthRouter } from './server/authRoutes.ts';
import {
  firebaseConfig,
  isCloudinaryConfigured,
  isGeminiConfigured,
  serverConfig,
  validateStartupConfiguration,
} from './server/config.ts';
import { createUploadRouter } from './server/uploads.ts';

async function startServer() {
  const startup = validateStartupConfiguration();
  if (!startup.ok) {
    console.error('[NALVORIQ AI Startup Error]', startup.errors.join(' '));
  }
  for (const warn of startup.warnings) {
    console.warn('[NALVORIQ AI Config Warning]', warn);
  }

  const app = express();
  app.set('trust proxy', 1);

  const generalLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please wait a moment and try again.' },
  });

  const agentLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Rate limit exceeded for AI agent endpoints. Please wait a minute.' },
  });

  app.use('/api', generalLimiter);

  // Health & public runtime capability check (never exposes secrets)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: startup.ok ? 'ok' : 'misconfigured',
      firebaseConfigured: Boolean(firebaseConfig),
      geminiConfigured: isGeminiConfigured(),
      cloudinaryConfigured: isCloudinaryConfigured(),
      errors: startup.errors,
      warnings: startup.warnings,
    });
  });

  app.use('/api/auth', createAuthRouter());
  app.use('/api/uploads', createUploadRouter());
  app.use('/api/agent', agentLimiter, createAgentRouter());
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });
  app.use('/api', apiErrorHandler);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(serverConfig.port, '0.0.0.0', () => {
    console.log(`NALVORIQ AI server listening on http://0.0.0.0:${serverConfig.port}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup failure:', err);
  process.exit(1);
});
