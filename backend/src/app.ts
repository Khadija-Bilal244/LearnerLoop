/** Express application: security middleware, routers under the API prefix, error handling. */
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { corsOrigins, env } from './config/env.js';
import { logger } from './lib/logger.js';
import { loadUser } from './middleware/auth.js';
import { requireAjaxHeader } from './middleware/csrf.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { authRouter } from './routes/auth.js';
import { meRouter } from './routes/me.js';
import { assessmentsRouter } from './routes/assessments.js';
import { sessionsRouter } from './routes/sessions.js';
import { learnRouter } from './routes/learn.js';
import { researchRouter } from './routes/research.js';
import { teachRouter } from './routes/teach.js';
import { contentRouter, studyContentRouter } from './routes/content.js';
import { adminRouter, auditRouter, modelsRouter } from './routes/admin.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } }),
  );
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || corsOrigins.includes(origin)),
      credentials: true,
      allowedHeaders: ['Content-Type', 'X-Requested-With'],
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      maxAge: 600,
    }),
  );
  if (env.NODE_ENV !== 'test') {
    app.use(
      pinoHttp({
        logger,
        customLogLevel: (_req, res, err) =>
          err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
        serializers: {
          req: (r) => ({ method: r.method, url: r.url }),
          res: (r) => ({ statusCode: r.statusCode }),
        },
      }),
    );
  }
  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());

  const api = express.Router();
  api.get('/health', (_req, res) => res.json({ status: 'ok' }));
  api.use(requireAjaxHeader);
  api.use(loadUser);
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  api.use('/auth', authRouter);
  api.use('/me', meRouter);
  api.use('/assessments', assessmentsRouter);
  api.use('/learn', learnRouter);
  api.use('/research', researchRouter);
  api.use('/teach', teachRouter);
  api.use('/content', contentRouter);
  api.use('/study', studyContentRouter);
  api.use('/models', modelsRouter);
  api.use('/audit', auditRouter);
  api.use('/admin', adminRouter);
  api.use('/', sessionsRouter); // /sessions/* and /practice

  app.use(env.API_PREFIX, api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
