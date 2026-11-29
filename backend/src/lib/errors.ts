/** Error with an HTTP status, a stable code and optional per-field messages. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = `HTTP_${status}`,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, fields?: Record<string, string>, code = 'BAD_REQUEST') =>
  new HttpError(400, message, code, fields);
export const unauthorized = (message = 'Sign in to continue.') =>
  new HttpError(401, message, 'UNAUTHENTICATED');
export const forbidden = (message = 'You do not have access to this.') =>
  new HttpError(403, message, 'FORBIDDEN');
export const notFound = (message = 'Not found.') => new HttpError(404, message, 'NOT_FOUND');
export const conflict = (message: string, code = 'CONFLICT') => new HttpError(409, message, code);
export const unavailable = (message: string, code = 'SERVICE_UNAVAILABLE') =>
  new HttpError(503, message, code);
