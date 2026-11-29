import type { RequestHandler } from 'express';
import { forbidden } from '../lib/errors.js';

/**
 * CSRF defence for cookie sessions: state-changing requests must carry the custom header the
 * frontend always sends. Browsers cannot add it cross-site without a CORS preflight, which the
 * CORS allow-list refuses. Combined with SameSite=Lax cookies.
 */
export const requireAjaxHeader: RequestHandler = (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-Requested-With') !== 'XMLHttpRequest') return next(forbidden('Missing request header.'));
  next();
};
