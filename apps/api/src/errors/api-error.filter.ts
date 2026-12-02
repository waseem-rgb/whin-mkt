import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiError } from './api-error.js';
import { type ErrorCode, type Language, languageFrom, messageIn } from './messages.js';
import { requestIdOf } from './request-id.js';

/** Nest's own HTTP errors (e.g. an unknown route) mapped to our codes by status. */
const CODE_BY_STATUS: Record<number, ErrorCode> = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  // M05 system test: a body over the size limit (the JSON reader's 413).
  413: 'payload_too_large',
  429: 'too_many_requests',
  503: 'service_unavailable',
};

/**
 * Sends every error in one format, with the message in the caller's language (EN/AR/HI):
 * { "error": { "code": "not_found", "message": "…", "fields": [ … ], "requestId": "…" } }
 * Unexpected errors are logged with the request id (never the request body) and answered as 500.
 */
@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('ApiErrorFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const requestId = requestIdOf(request, response);
    // M00-04: a signed-in person gets errors in their saved language; others in the browser's.
    const language =
      (request as Request & { auth?: { user: { language: Language } } }).auth?.user.language ??
      languageFrom(request.headers['accept-language']);
    const error = this.toApiError(exception, requestId);

    if (response.headersSent) {
      response.end();
      return;
    }
    for (const [name, value] of Object.entries(error.headers)) response.setHeader(name, value);
    response
      .status(error.status)
      .setHeader('Content-Language', language)
      .json({
        error: {
          code: error.code,
          message: messageIn(error.code, language),
          ...(error.fields.length > 0 && {
            fields: error.fields.map((field) => ({
              field: field.field,
              code: field.code,
              message: messageIn(field.code, language),
            })),
          }),
          ...(error.details && { details: error.details }),
          requestId,
        },
      });
  }

  private toApiError(exception: unknown, requestId: string): ApiError {
    if (exception instanceof ApiError) return exception;
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code = CODE_BY_STATUS[status] ?? (status >= 500 ? 'internal_error' : 'bad_request');
      return new ApiError(status, code);
    }
    this.logger.error(
      `Request ${requestId}: ${exception instanceof Error ? exception.stack : String(exception)}`,
    );
    return new ApiError(500, 'internal_error');
  }
}
