import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppLogger } from '../common/logger.js';
import { ProblemException, safePath } from '../common/problem.js';
import { Prisma } from '../generated/prisma/client.js';
import { contextOf } from './request-context.js';

const UNREACHABLE_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'ECONNREFUSED']);

@Injectable()
@Catch()
export class ProblemFilter implements ExceptionFilter {
  constructor(private readonly logger: AppLogger) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    this.respond(error, http.getRequest<Request>(), http.getResponse<Response>());
  }

  respond(error: unknown, request: Request, response: Response): void {
    const { requestId } = contextOf(request);
    const problem = toProblem(error);
    if (problem !== error && problem.status >= 500)
      this.logger.failure('Request failed', error, { requestId });
    if (response.headersSent) {
      response.end();
      return;
    }
    if (problem.status === 401) response.setHeader('WWW-Authenticate', 'Bearer');
    if (problem.retryAfterSeconds !== undefined) {
      response.setHeader('Retry-After', problem.retryAfterSeconds);
    }
    response
      .status(problem.status)
      .type('application/problem+json')
      .send(JSON.stringify(problem.toDocument(requestId, safePath(request.originalUrl))));
  }
}

export function toProblem(error: unknown): ProblemException {
  if (error instanceof ProblemException) return error;
  if (error instanceof HttpException && error.getStatus() === 404) {
    return new ProblemException('not-found', 'There is no such operation.');
  }
  const type = (error as { type?: unknown } | null)?.type;
  if (type === 'entity.too.large') {
    return new ProblemException('payload-too-large', 'The request body is too large.');
  }
  if (typeof type === 'string' && /^(entity|encoding|charset|request|parameters)\./.test(type)) {
    return new ProblemException('malformed-body', 'The request body is not valid JSON.');
  }
  if (error instanceof URIError) return new ProblemException('not-found');
  if (isUnreachable(error)) {
    return new ProblemException('service-unavailable', 'The database does not answer.');
  }
  return new ProblemException('internal-error', 'The request could not be completed.');
}

function isUnreachable(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientInitializationError) return true;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && UNREACHABLE_CODES.has(code);
}
