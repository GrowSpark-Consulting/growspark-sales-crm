import { useQuery } from "@tanstack/react-query";
import {
  PERMISSIONS,
  type AiStatusResponse,
  type AiUsageResponse,
  type FollowUpRecipientResponse,
  type FollowUpRecordType,
} from "@growspark/shared";
import { apiGet } from "@/lib/api-client";
import { useMe } from "@/hooks/use-me";

export const AI_QUERY_KEY_ROOT = "ai" as const;

export type AiFeatureKey = keyof AiStatusResponse["data"]["features"];

/** Whether AI is switched on, and which features are live. Cached for a minute. */
export function useAiStatus() {
  return useQuery({
    queryKey: [AI_QUERY_KEY_ROOT, "status"],
    queryFn: () => apiGet<AiStatusResponse>("/api/v1/ai/status"),
    staleTime: 60_000,
    retry: false,
  });
}

/**
 * True only when AI is on, this feature has shipped, AND the signed-in user
 * holds `ai:use`. Anything unexpected (still loading, an error, an odd
 * response) counts as "not available", so a failure here can only ever hide an
 * AI button, never break a page. The API enforces all of it again.
 */
export function useAiFeature(feature: AiFeatureKey): boolean {
  const me = useMe();
  const status = useAiStatus();
  const permissions = me.data?.data?.permissions;
  const canUse = Array.isArray(permissions) && permissions.includes(PERMISSIONS.AI_USE);
  const data = status.data?.data;
  return canUse && data?.enabled === true && data.features?.[feature] === true;
}

/** Admin only (settings:manage): counts and limits for Settings → Organisation. */
export function useAiUsage(enabled: boolean) {
  return useQuery({
    queryKey: [AI_QUERY_KEY_ROOT, "usage"],
    queryFn: () => apiGet<AiUsageResponse>("/api/v1/ai/usage"),
    enabled,
    retry: false,
  });
}

/** Which contact details a lead / deal contact has (booleans only), so the draft panel can enable Email / WhatsApp. */
export function useFollowUpRecipient(recordType: FollowUpRecordType, recordId: string, enabled: boolean) {
  return useQuery({
    queryKey: [AI_QUERY_KEY_ROOT, "recipient", recordType, recordId],
    queryFn: () =>
      apiGet<FollowUpRecipientResponse>(`/api/v1/ai/recipient?recordType=${recordType}&recordId=${encodeURIComponent(recordId)}`),
    enabled,
    staleTime: 0,
    retry: false,
  });
}
