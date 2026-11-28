export class ApiError extends Error {
  constructor(status, code, message, headers = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  // Our own errors are safe to show; so are the 4xx errors of express-oauth2-jwt-bearer
  // and body-parser. Anything else is unexpected and is not leaked to the client.
  const exposed = err instanceof ApiError || (err.status >= 400 && err.status < 500);
  if (!exposed) {
    console.error(err);
    return res.status(500).json({ error: 'server_error', message: 'Something went wrong' });
  }
  res
    .status(err.status)
    .set(err.headers ?? {})
    .json({ error: err.code ?? (err.status === 401 ? 'unauthorized' : 'bad_request'), message: err.message });
}
