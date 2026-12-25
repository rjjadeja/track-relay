import { Injectable, LoggerService } from '@nestjs/common';
import { pino } from 'pino';

const HIDDEN_FIELDS = [
  'authorization',
  'password',
  'token',
  'accessToken',
  'refreshToken',
  'secret',
  'credentials',
  'body',
];

/** JSON lines on standard output. */
@Injectable()
export class AppLogger implements LoggerService {
  private readonly logger: pino.Logger;

  constructor(level: string, destination?: pino.DestinationStream) {
    const options: pino.LoggerOptions = {
      level,
      base: undefined,
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
      redact: {
        paths: HIDDEN_FIELDS.flatMap((field) => [field, `*.${field}`, `*["x-api-key"]`]),
        censor: '[redacted]',
      },
    };
    this.logger = destination ? pino(options, destination) : pino(options);
  }

  info(message: string, fields: object = {}): void {
    this.logger.info(fields, message);
  }

  failure(message: string, error: unknown, fields: object = {}): void {
    this.logger.error({ ...fields, err: error }, message);
  }

  log(message: unknown, context?: string): void {
    this.logger.info({ context }, String(message));
  }

  warn(message: unknown, context?: string): void {
    this.logger.warn({ context }, String(message));
  }

  error(message: unknown, stack?: string, context?: string): void {
    this.logger.error({ context, stack }, String(message));
  }

  debug(message: unknown, context?: string): void {
    this.logger.debug({ context }, String(message));
  }
}
