import { AI_ERRORS, type AiErrorCode } from '@growspark/shared';
import { ApiError } from '../../middleware/error-handler.js';

/**
 * An AI failure. It is an ApiError, so the central error handler already
 * turns it into the API's normal `{ error: { code, message, requestId } }`
 * shape with the HTTP status from the plan's error table. `providerStatus`
 * is for logs only (never the key, never the prompt).
 */
export class AiError extends ApiError {
  constructor(
    code: AiErrorCode,
    public readonly providerStatus?: number | string,
  ) {
    super(AI_ERRORS[code].status, code, AI_ERRORS[code].message);
  }
}
