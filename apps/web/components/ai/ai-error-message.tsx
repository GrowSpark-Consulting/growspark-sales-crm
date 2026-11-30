import { AI_ERRORS, isAiErrorCode } from "@growspark/shared";
import { ApiError } from "@/lib/api-client";
import { Alert, AlertDescription } from "@/components/ui/alert";

/** Turns an AI error code into the friendly text from the plan; anything else gets a safe generic line. */
export function aiErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (isAiErrorCode(error.code)) return AI_ERRORS[error.code].message;
    // Ordinary API errors (not found, no permission, validation) already carry a readable message.
    if (error.status >= 400 && error.status < 500) return error.message;
  }
  return AI_ERRORS.AI_PROVIDER_ERROR.message;
}

/** One shared way to show an AI failure. The surrounding panel stays open so the user can retry. */
export function AiErrorMessage({ error }: { error: unknown }) {
  return (
    <Alert variant="destructive">
      <AlertDescription>{aiErrorText(error)}</AlertDescription>
    </Alert>
  );
}
