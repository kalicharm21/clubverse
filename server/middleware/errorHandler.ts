import crypto from 'node:crypto';
import type {NextFunction, Request, Response} from 'express';
import {AppError} from '../shared/errors/AppError.ts';
import {sendError} from '../shared/responses/apiResponse.ts';

function resolveRequestId(req: Request, res: Response): string {
  const existingHeader = req.header('x-request-id')?.trim();
  const requestId =
    existingHeader && /^[a-zA-Z0-9_-]{8,128}$/.test(existingHeader)
      ? existingHeader
      : crypto.randomUUID();
  res.setHeader('X-Request-Id', requestId);
  return requestId;
}

function buildErrorDetails(
  requestId: string,
  title: string,
  extraDetails?: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...(extraDetails ?? {}),
    title,
    requestId,
  };
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = resolveRequestId(req, res);

  if (err instanceof AppError) {
    const errWithTitle = err as AppError & {title?: string};
    const detailsTitle = (err.details as Record<string, unknown> | undefined)?.title;
    const titleFromDetails =
      typeof detailsTitle === 'string' && detailsTitle.trim()
        ? detailsTitle.trim()
        : undefined;
    const title =
      errWithTitle.title ||
      titleFromDetails ||
      (err.statusCode === 409
        ? 'Action conflict'
        : err.statusCode === 403
          ? 'Permission denied'
          : err.statusCode === 401
            ? 'Sign in required'
            : err.statusCode === 400
              ? 'Invalid request'
              : 'Unable to complete request');

    sendError(
      res,
      err.statusCode,
      err.code,
      err.message,
      buildErrorDetails(
        requestId,
        title,
        err.details as Record<string, unknown> | undefined,
      ),
    );
    return;
  }

  const errObj = err as {
    code?: string;
    message?: string;
    cause?: {code?: string; message?: string};
  };
  const pgCode = errObj?.cause?.code || errObj?.code;
  if (
    pgCode &&
    [
      '28P01',
      '28000',
      'ECONNREFUSED',
      'ETIMEDOUT',
      'ENETUNREACH',
      'ENOTFOUND',
      '57P01',
      '57P03',
    ].includes(pgCode)
  ) {
    console.error(`[Database Error ${pgCode}] requestId=${requestId}`);
    sendError(
      res,
      503,
      'DATABASE_UNAVAILABLE',
      'We are temporarily unable to save your changes. Please try again shortly.',
      buildErrorDetails(requestId, 'Service temporarily unavailable'),
    );
    return;
  }

  console.error(`[Unhandled Server Error] requestId=${requestId}`);
  sendError(
    res,
    500,
    'INTERNAL_SERVER_ERROR',
    'We could not complete your request due to a server issue. Please try again.',
    buildErrorDetails(requestId, 'Unable to complete request'),
  );
}