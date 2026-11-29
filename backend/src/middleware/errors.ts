import type { ErrorRequestHandler, RequestHandler } from 'express';
import { MulterError } from 'multer';
import { ZodError } from 'zod';
import { HttpError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({ message: `No route for ${req.method} ${req.path}`, code: 'NOT_FOUND' });
};

/** Every error leaves the API as `{ message, code, fields? }` (the frontend's ApiError shape). */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  void _next;
  if (err instanceof HttpError) {
    return res.status(err.status).json({ message: err.message, code: err.code, fields: err.fields });
  }
  if (err instanceof ZodError) {
    const fields: Record<string, string> = {};
    for (const i of err.issues) fields[i.path.join('.') || '_'] = i.message;
    return res.status(400).json({ message: 'Some fields need attention.', code: 'VALIDATION', fields });
  }
  if (err instanceof MulterError) {
    return res.status(400).json({ message: 'The uploaded frames were not accepted.', code: err.code });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'The request body is not valid JSON.', code: 'BAD_JSON' });
  }
  if (err?.code === 11000) {
    return res.status(409).json({ message: 'This already exists.', code: 'DUPLICATE' });
  }
  logger.error({ err, path: req.path }, 'Unhandled error');
  res.status(500).json({ message: 'Something went wrong on the server.', code: 'INTERNAL' });
};
