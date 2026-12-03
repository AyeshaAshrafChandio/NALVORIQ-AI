import type { NextFunction, Request, Response } from 'express';

export function apiErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  const errObj = err as {
    type?: unknown;
    status?: unknown;
    statusCode?: unknown;
    message?: unknown;
  };

  if (errObj?.type === 'entity.too.large') {
    res.status(413).json({
      error: 'Uploaded payload exceeds the server JSON size limit. Please upload a file under 5 MB.',
    });
    return;
  }

  if (errObj?.type === 'entity.parse.failed') {
    res.status(400).json({
      error: 'Malformed JSON request body.',
    });
    return;
  }

  const rawStatus =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.statusCode === 'number'
      ? errObj.statusCode
      : 500;
  const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
  const message =
    err instanceof Error && err.message.trim()
      ? err.message
      : 'Unexpected API server error.';

  res.status(status).json({ error: message });
}
