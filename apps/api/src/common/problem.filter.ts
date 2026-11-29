import { Catch, HttpException, HttpStatus, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Request, Response } from 'express';

/**
 * RFC 9457 problem details for every error. `code` is a stable identifier for localized UI messages.
 * Unexpected errors return a generic 500 — internal messages and stack traces never reach the client.
 */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  instance?: string;
}

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

function codeFromStatus(status: number): string {
  return (TITLES[status] ?? 'Error').toUpperCase().replace(/[^A-Z]+/g, '_');
}

export function toProblem(exception: unknown, path: string): ProblemDetails {
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const body = exception.getResponse();
    const fields = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    const code = typeof fields.code === 'string' ? fields.code : codeFromStatus(status);
    const detail = typeof fields.detail === 'string' ? fields.detail : typeof body === 'string' ? body : undefined;
    return {
      type: `https://github.com/tutuu9/Finoryt/blob/main/docs/architecture/api.md#${code.toLowerCase()}`,
      title: TITLES[status] ?? 'Error',
      status,
      code,
      ...(detail && { detail }),
      instance: path,
    };
  }
  return { type: 'about:blank', title: TITLES[500] as string, status: HttpStatus.INTERNAL_SERVER_ERROR, code: 'INTERNAL_ERROR', instance: path };
}

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ProblemDetails');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();
    const problem = toProblem(exception, request.path);
    if (problem.status >= 500 && !(exception instanceof HttpException)) {
      this.logger.error(`Unhandled error on ${request.method} ${request.path}: ${(exception as Error)?.name ?? 'unknown'}`);
    }
    response.status(problem.status).type('application/problem+json').send(JSON.stringify(problem));
  }
}
