/**
 * Global operational error class mapped by the Express error handler
 * into the shared `ApiErrorResponse` contract (`{ error, code, details }`).
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, string[]>;
  readonly isOperational: boolean;

  constructor(
    statusCode: number,
    message: string,
    options: {
      code?: string;
      details?: Record<string, string[]>;
      isOperational?: boolean;
      cause?: unknown;
    } = {}
  ) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = options.code ?? defaultCodeForStatus(statusCode);
    this.details = options.details;
    this.isOperational = options.isOperational ?? statusCode < 500;
  }

  static badRequest(
    message: string,
    details?: Record<string, string[]>,
    code = 'BAD_REQUEST'
  ): AppError {
    return new AppError(400, message, { code, details });
  }

  static unauthorized(
    message = 'Authentication required',
    code = 'UNAUTHORIZED'
  ): AppError {
    return new AppError(401, message, { code });
  }

  static forbidden(
    message = 'Forbidden',
    code = 'FORBIDDEN'
  ): AppError {
    return new AppError(403, message, { code });
  }

  static notFound(
    message = 'Not found',
    code = 'NOT_FOUND'
  ): AppError {
    return new AppError(404, message, { code });
  }

  static conflict(
    message: string,
    code = 'CONFLICT'
  ): AppError {
    return new AppError(409, message, { code });
  }

  static payloadTooLarge(
    message = 'Request payload too large',
    code = 'PAYLOAD_TOO_LARGE'
  ): AppError {
    return new AppError(413, message, { code });
  }

  static tooManyRequests(
    message = 'Too many requests',
    code = 'RATE_LIMITED'
  ): AppError {
    return new AppError(429, message, { code });
  }

  static internal(
    message = 'Internal server error',
    code = 'INTERNAL_ERROR',
    cause?: unknown
  ): AppError {
    return new AppError(500, message, {
      code,
      isOperational: false,
      cause,
    });
  }
}

function defaultCodeForStatus(statusCode: number): string {
  switch (statusCode) {
    case 400:
      return 'BAD_REQUEST';
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 413:
      return 'PAYLOAD_TOO_LARGE';
    case 429:
      return 'RATE_LIMITED';
    default:
      return statusCode >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR';
  }
}
