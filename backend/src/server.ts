import mongoose from 'mongoose';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { connectDb } from './db/connect.js';
import { createApp } from './app.js';

async function main() {
  await connectDb();
  const server = createApp().listen(env.PORT, () =>
    logger.info({ port: env.PORT, prefix: env.API_PREFIX }, 'LearnerLoop API listening'),
  );
  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    server.close(() => {
      mongoose.disconnect().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start');
  process.exit(1);
});
