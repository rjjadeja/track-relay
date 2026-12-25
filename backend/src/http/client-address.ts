import type { NextFunction, Request, Response } from 'express';

/**
 * Takes the client address from a header that the proxy always overwrites. Without a header name,
 * or when the header is missing, the address that Express found stays.
 */
export function clientAddress(header: string) {
  return (request: Request, _response: Response, next: NextFunction): void => {
    const address = header ? request.get(header)?.trim() : undefined;
    if (address) {
      Object.defineProperty(request, 'ip', { value: address.slice(0, 100), configurable: true });
    }
    next();
  };
}
