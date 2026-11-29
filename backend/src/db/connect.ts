import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

export async function connectDb(url = env.MONGO_URL) {
  mongoose.set('strictQuery', true);
  await mongoose.connect(url, { serverSelectionTimeoutMS: 8000 });
  logger.info({ db: mongoose.connection.name }, 'MongoDB connected');
  return mongoose.connection;
}

export async function pingDb(): Promise<number | null> {
  const t = Date.now();
  try {
    await mongoose.connection.db?.admin().command({ ping: 1 });
    return Date.now() - t;
  } catch {
    return null;
  }
}
