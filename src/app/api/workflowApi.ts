import { ApiError } from "../auth/api";
import type {
  AdminOverviewResponseDto,
  SessionCounts,
  TaskOutcomeEventDto,
  TaskOutcomeStatus,
} from "../auth/types";

async function workflowJson<T>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(url, {
    ...init,
    credentials: "include",
    headers,
  });

  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  }

  if (!response.ok) {
    throw new ApiError(
      typeof parsed.error === "string"
        ? parsed.error
        : `Request failed (${response.status})`,
      response.status,
      typeof parsed.code === "string" ? parsed.code : undefined,
    );
  }

  return parsed as unknown as T;
}

export const workflowApi = {
  getAdminOverview: (date?: string) => {
    const trimmed = date?.trim() ?? "";
    const qs = trimmed ? `?date=${encodeURIComponent(trimmed)}` : "";
    return workflowJson<AdminOverviewResponseDto>(
      `/api/admin/reports/overview${qs}`,
    );
  },

  getAdminTaskHistory: (
    params: {
      date?: string;
      portalSlot?: number;
      status?: TaskOutcomeStatus | "";
      userId?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) => {
    const query = new URLSearchParams();
    if (params.date?.trim()) query.set("date", params.date.trim());
    if (params.portalSlot !== undefined) {
      query.set("portalSlot", String(params.portalSlot));
    }
    if (params.status) query.set("status", params.status);
    if (params.userId?.trim()) query.set("userId", params.userId.trim());
    if (params.limit !== undefined) query.set("limit", String(params.limit));
    if (params.offset !== undefined) query.set("offset", String(params.offset));
    const qs = query.toString();
    return workflowJson<{
      date: string | null;
      stationTimezone: string;
      limit: number;
      offset: number;
      totalCount: number;
      items: TaskOutcomeEventDto[];
    }>(`/api/admin/reports/task-history${qs ? `?${qs}` : ""}`);
  },

  submitTaskCompletion: (
    sessionId: string,
    payload: {
      reason: string;
      remarks: string;
      clientRequestId?: string;
    },
  ) =>
    workflowJson<{
      ok: boolean;
      idempotentReplay: boolean;
      status: "COMPLETED";
      taskStatus: TaskOutcomeStatus;
      completedAt: string | null;
      taskEvent: TaskOutcomeEventDto;
      counts: SessionCounts;
    }>(`/api/scan-sessions/${sessionId}/complete`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};
