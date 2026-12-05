import type {
  ActiveScanSessionDto,
  AdminPortalAwbReportResponseDto,
  AdminPortalEventsReportResponseDto,
  AdminPortalFolderDto,
  AdminSessionDrilldownDto,
  AppConfigEntryDto,
  AuditLogDto,
  AuthUser,
  DeveloperDiagnosticsDto,
  ManagedUserDto,
  PortalDto,
  ScanResultType,
  ScanSource,
  SecurityEventDto,
  SessionCounts,
  UserRole,
  UserSessionSummaryDto,
} from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function extractApiErrorMessage(
  response: Pick<Response, "status" | "headers">,
  parsed: Record<string, unknown>,
  rawText: string,
): string {
  if (typeof parsed.error === "string" && parsed.error.trim().length > 0) {
    return parsed.error;
  }

  const vercelError = response.headers.get("x-vercel-error");
  if (vercelError === "NOT_FOUND" || response.status === 404) {
    return "API service unreachable (HTTP 404). Verify the backend /api deployment.";
  }

  if (
    response.status === 502 ||
    response.status === 503 ||
    response.status === 504
  ) {
    return `Backend API temporarily unavailable (HTTP ${response.status}). Please retry in a moment.`;
  }

  const trimmed = rawText.trim();
  if (trimmed && !/<html|<!doctype/i.test(trimmed)) {
    const firstLine = trimmed.split(/\r?\n/)[0]?.trim() ?? "";
    if (firstLine) {
      return `HTTP ${response.status}: ${firstLine.slice(0, 160)}`;
    }
  }

  return `Request failed (HTTP ${response.status}).`;
}

async function apiJson<T>(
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
      extractApiErrorMessage(response, parsed, text),
      response.status,
      typeof parsed.code === "string" ? parsed.code : undefined,
    );
  }

  return parsed as unknown as T;
}

export const api = {
  getMe: () =>
    apiJson<{ user: AuthUser; stationTimezone: string }>("/api/auth/me"),

  login: (userId: string, password: string) =>
    apiJson<{ user: AuthUser; stationTimezone: string }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ userId, password }),
    }),

  logout: () =>
    apiJson<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),

  changePassword: (currentPassword: string, newPassword: string) =>
    apiJson<{ ok: boolean; user: AuthUser }>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  resetPasswordWithToken: (token: string, newPassword: string) =>
    apiJson<{ ok: boolean }>("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ token, newPassword }),
    }),

  getPortals: () => apiJson<{ portals: PortalDto[] }>("/api/portals"),

  updatePortal: (
    slotNumber: number,
    payload: { name?: string; code?: string; isActive?: boolean },
  ) =>
    apiJson<{ portal: PortalDto }>(`/api/admin/portals/${slotNumber}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  uploadManifest: (
    portalSlot: number,
    file: File,
    clientRequestId?: string,
  ) => {
    const formData = new FormData();
    formData.append("portalSlot", String(portalSlot));
    if (clientRequestId) {
      formData.append("clientRequestId", clientRequestId);
    }
    formData.append("file", file);

    return apiJson<{
      idempotentReplay?: boolean;
      referenceId?: string;
      manifest: {
        id: string;
        referenceId?: string;
        fileName: string;
        totalAwbs: number;
        duplicatesIgnored: number;
        invalidIgnored: number;
        sha256: string;
        uploadedAt: string;
        reportDate: string;
      };
      session: {
        id: string;
        referenceId?: string;
        portalSlot: number;
        portalName: string;
        portalCode: string;
        status: "ACTIVE" | "COMPLETED";
        reportDate: string;
        awbs: string[];
        counts: SessionCounts;
      };
    }>("/api/manifest-uploads", {
      method: "POST",
      body: formData,
    });
  },

  listMySessions: () =>
    apiJson<{ sessions: UserSessionSummaryDto[] }>("/api/scan-sessions"),

  getSessionDetail: (sessionId: string) =>
    apiJson<{ session: ActiveScanSessionDto }>(
      `/api/scan-sessions/${sessionId}`,
    ),

  submitScans: (
    sessionId: string,
    events: Array<{
      clientEventId: string;
      awb: string;
      source: ScanSource;
      clientCapturedAt: string;
    }>,
  ) =>
    apiJson<{
      results: Array<{
        clientEventId: string;
        scanSessionId: string;
        awb: string;
        source: ScanSource;
        result: ScanResultType;
        reason: string;
        serverRecordedAt: string;
        idempotentReplay: boolean;
        counts: SessionCounts;
      }>;
      counts: SessionCounts;
    }>(`/api/scan-sessions/${sessionId}/scans`, {
      method: "POST",
      body: JSON.stringify({ events }),
    }),

  completeSession: (sessionId: string) =>
    apiJson<{
      ok: boolean;
      status: "COMPLETED";
      completedAt: string;
      counts: SessionCounts;
    }>(`/api/scan-sessions/${sessionId}/complete`, { method: "POST" }),

  createExport: (
    sessionId: string,
    exportType: "MISSING_CSV" | "FULL_SESSION_CSV",
  ) =>
    apiJson<{
      exportId: string;
      referenceId?: string;
      fileName: string;
      exportType: string;
      rowCount: number;
      exportedAt: string;
      csv: string;
    }>(`/api/scan-sessions/${sessionId}/exports`, {
      method: "POST",
      body: JSON.stringify({ exportType }),
    }),

  getDailyReports: (params: {
    date?: string;
    portalSlot?: number;
    userId?: string;
    status?: string;
    limit?: number;
    offset?: number;
  }) => {
    const query = new URLSearchParams();
    if (params.date) query.set("date", params.date);
    if (params.portalSlot) query.set("portalSlot", String(params.portalSlot));
    if (params.userId) query.set("userId", params.userId);
    if (params.status) query.set("status", params.status);
    if (params.limit !== undefined) query.set("limit", String(params.limit));
    if (params.offset !== undefined) query.set("offset", String(params.offset));
    const qs = query.toString();
    return apiJson<{
      date: string;
      stationTimezone: string;
      portals: AdminPortalFolderDto[];
    }>(`/api/admin/reports/daily${qs ? `?${qs}` : ""}`);
  },

  getAdminSessionDrilldown: (
    sessionId: string,
    params?: { awbLimit?: number; awbOffset?: number; eventLimit?: number },
  ) => {
    const query = new URLSearchParams();
    if (params?.awbLimit !== undefined) {
      query.set("awbLimit", String(params.awbLimit));
    }
    if (params?.awbOffset !== undefined) {
      query.set("awbOffset", String(params.awbOffset));
    }
    if (params?.eventLimit !== undefined) {
      query.set("eventLimit", String(params.eventLimit));
    }
    const qs = query.toString();
    return apiJson<{ session: AdminSessionDrilldownDto }>(
      `/api/admin/reports/sessions/${sessionId}${qs ? `?${qs}` : ""}`,
    );
  },

  getAdminPortalAwbs: (
    slotNumber: number,
    params: {
      date?: string;
      status?: "PENDING" | "SCANNED" | "";
      search?: string;
      sessionId?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) => {
    const query = new URLSearchParams();
    if (params.date) query.set("date", params.date);
    if (params.status) query.set("status", params.status);
    if (params.search?.trim()) query.set("search", params.search.trim());
    if (params.sessionId) query.set("sessionId", params.sessionId);
    if (params.limit !== undefined) query.set("limit", String(params.limit));
    if (params.offset !== undefined) query.set("offset", String(params.offset));
    const qs = query.toString();
    return apiJson<AdminPortalAwbReportResponseDto>(
      `/api/admin/reports/portals/${slotNumber}/awbs${qs ? `?${qs}` : ""}`,
    );
  },

  getAdminPortalEvents: (
    slotNumber: number,
    params: {
      date?: string;
      result?: ScanResultType | "";
      source?: ScanSource | "";
      search?: string;
      sessionId?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) => {
    const query = new URLSearchParams();
    if (params.date) query.set("date", params.date);
    if (params.result) query.set("result", params.result);
    if (params.source) query.set("source", params.source);
    if (params.search?.trim()) query.set("search", params.search.trim());
    if (params.sessionId) query.set("sessionId", params.sessionId);
    if (params.limit !== undefined) query.set("limit", String(params.limit));
    if (params.offset !== undefined) query.set("offset", params.offset.toString());
    const qs = query.toString();
    return apiJson<AdminPortalEventsReportResponseDto>(
      `/api/admin/reports/portals/${slotNumber}/events${qs ? `?${qs}` : ""}`,
    );
  },

  getAuditLogs: (limit = 100) =>
    apiJson<{ logs: AuditLogDto[] }>(`/api/admin/audit-logs?limit=${limit}`),

  getUsers: () => apiJson<{ users: ManagedUserDto[] }>("/api/admin/users"),

  createUser: (payload: {
    userId: string;
    displayName: string;
    password: string;
    role: UserRole;
  }) =>
    apiJson<{ user: ManagedUserDto }>("/api/admin/users", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateUser: (
    id: string,
    payload: { displayName?: string; role?: UserRole; isActive?: boolean },
  ) =>
    apiJson<{ user: ManagedUserDto }>(`/api/admin/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  issuePasswordReset: (id: string) =>
    apiJson<{ resetToken: string; userId: string; expiresAt: string }>(
      `/api/admin/users/${id}/reset-password`,
      { method: "POST" },
    ),

  getDeveloperDiagnostics: () =>
    apiJson<DeveloperDiagnosticsDto>("/api/developer/diagnostics"),

  getDeveloperConfig: () =>
    apiJson<{ config: AppConfigEntryDto[] }>("/api/developer/config"),

  updateDeveloperConfig: (payload: {
    stationTimezone?: string;
    maxUploadBytes?: number;
    maxManifestRows?: number;
    sessionTtlHours?: number;
    lockoutThreshold?: number;
    lockoutMinutes?: number;
  }) =>
    apiJson<{ config: AppConfigEntryDto[] }>("/api/developer/config", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  getSecurityEvents: (severity?: "INFO" | "WARN" | "HIGH") => {
    const qs = severity ? `?severity=${severity}` : "";
    return apiJson<{ events: SecurityEventDto[] }>(
      `/api/developer/security-events${qs}`,
    );
  },
};
