export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}
export class RateLimitError extends HttpError {
  constructor(
    public retryAfter: number,
    public scope: string,
  ) {
    super(429, 'Too many requests. Please wait and retry.', 'RATE_LIMITED');
  }
}
