/**
 * Seeds the database. Safe to run repeatedly: it only inserts what is missing.
 *   npm run seed                 curriculum, question bank, study, config, model registry
 *   npm run seed -- --demo       also demo accounts (password demo1234; refused in production)
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run seed    create or reset an admin account
 */
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { connectDb } from '../db/connect.js';
import { seedDatabase } from './seed-data.js';

const demo = process.argv.includes('--demo');
if (demo && env.NODE_ENV === 'production') {
  console.error('Refusing to create demo accounts in production.');
  process.exit(1);
}
const adminEmail = process.env.ADMIN_EMAIL;
const adminPassword = process.env.ADMIN_PASSWORD;
if (adminEmail && (!adminPassword || adminPassword.length < 10)) {
  console.error('ADMIN_PASSWORD must be at least 10 characters.');
  process.exit(1);
}

try {
  await connectDb();
  await seedDatabase({
    demoUsers: demo,
    admin: adminEmail && adminPassword ? { email: adminEmail, password: adminPassword } : undefined,
    log: (m) => console.log(`  ${m}`),
  });
  console.log('Seed complete.');
} catch (err) {
  console.error('Seed failed:', err);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
