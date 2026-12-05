export type UserRole = "USER" | "ADMIN" | "DEVELOPER";

export type ScanSource = "hid" | "camera";

export type ScanResultType = "accepted" | "duplicate" | "invalid" | "unknown";

export type TaskOutcomeStatus = "COMPLETED";

export interface TaskOutcomeEventDto {
  id: string;
  referenceId?: string;
  scanSessionId?: string;
  portalSlot?: number;
  portalNameSnapshot?: string;
  portalCodeSnapshot?: string;
  currentPortalName?: string;
  taskStatus: TaskOutcomeStatus;
  reason: string;
  remarks?: string;
  actorUserId: string;
  actorDisplayName?: string;
  recordedAt: string;
  reportDate?: string;
  fileName?: string;
  sessionStatus?: "ACTIVE" | "COMPLETED";
  totalAwbs?: number;
  scannedCount?: number;
}

export interface AuthUser {
  id: string;
  userId: string;
  displayName: string;
  role: UserRole;
  mustChangePassword: boolean;
  sessionExpiresAt: string;
}

export interface PortalDto {
  slotNumber: number;
  code: string;
  name: string;
  isActive: boolean;
  updatedAt: string;
}

export interface SessionCounts {
  totalProducts: number;
  scannedCount: number;
  pendingCount: number;
  acceptedCount: number;
  duplicateCount: number;
  invalidCount: number;
  unknownCount: number;
}

export interface ScanEventDto {
  clientEventId: string;
  awb: string;
  result: ScanResultType;
  reason: string;
  source: ScanSource;
  serverRecordedAt: string;
}

export interface ActiveScanSessionDto {
  id: string;
  referenceId?: string;
  manifestId: string;
  portalSlot: number;
  portalName: string;
  portalCode: string;
  reportDate: string;
  status: "ACTIVE" | "COMPLETED";
  fileName: string;
  manifestDuplicatesIgnored: number;
  manifestInvalidIgnored: number;
  counts: SessionCounts;
  latestTaskOutcome?: TaskOutcomeStatus | null;
  latestTaskReason?: string | null;
  latestTaskRemarks?: string | null;
  latestTaskRecordedAt?: string | null;
  latestTaskByUserId?: string | null;
  latestTaskByDisplayName?: string | null;
  taskEvents?: TaskOutcomeEventDto[];
  manifestAwbs: string[];
  scannedAwbs: string[];
  recentEvents: ScanEventDto[];
}

export interface UserSessionSummaryDto {
  id: string;
  referenceId?: string;
  manifestId: string;
  portalSlot: number;
  portalName: string;
  portalCode: string;
  reportDate: string;
  createdByUserId: string;
  status: "ACTIVE" | "COMPLETED";
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  fileName: string;
  totalAwbs: number;
  scannedCount: number;
  latestTaskOutcome?: TaskOutcomeStatus | null;
  latestTaskReason?: string | null;
  latestTaskRemarks?: string | null;
  latestTaskRecordedAt?: string | null;
  latestTaskByUserId?: string | null;
  latestTaskByDisplayName?: string | null;
}

export interface AdminDailySessionDto {
  id: string;
  referenceId?: string;
  manifestId: string;
  portalSlot: number;
  portalNameAtUpload: string;
  portalCodeAtUpload: string;
  fileName: string;
  uploadedByUserId: string;
  uploadedAt: string;
  createdByUserId: string;
  scanningUserIds: string[];
  status: "ACTIVE" | "COMPLETED";
  startedAt: string | null;
  completedAt: string | null;
  totalAwbs: number;
  manifestDuplicatesIgnored: number;
  manifestInvalidIgnored: number;
  scannedCount: number;
  pendingCount: number;
  acceptedCount: number;
  duplicateCount: number;
  invalidCount: number;
  unknownCount: number;
  exportCount: number;
  reportDate?: string;
  latestTaskOutcome?: TaskOutcomeStatus | null;
  latestTaskReason?: string | null;
  latestTaskRemarks?: string | null;
  latestTaskRecordedAt?: string | null;
  latestTaskByUserId?: string | null;
  latestTaskByDisplayName?: string | null;
}

export interface AdminPortalFolderDto {
  slotNumber: number;
  code: string;
  currentName: string;
  isActive: boolean;
  sessionCount: number;
  totalAwbs: number;
  scannedCount: number;
  pendingCount: number;
  sessions: AdminDailySessionDto[];
}

export interface AdminSessionDrilldownDto {
  id: string;
  referenceId?: string;
  manifestId: string;
  portalSlot: number;
  portalNameSnapshot: string;
  portalCodeSnapshot: string;
  reportDate: string;
  createdByUserId: string;
  status: "ACTIVE" | "COMPLETED";
  startedAt: string | null;
  completedAt: string | null;
  latestTaskOutcome?: TaskOutcomeStatus | null;
  latestTaskReason?: string | null;
  latestTaskRemarks?: string | null;
  latestTaskRecordedAt?: string | null;
  latestTaskByUserId?: string | null;
  latestTaskByDisplayName?: string | null;
  taskEvents?: TaskOutcomeEventDto[];
  manifest: {
    id: string;
    referenceId?: string;
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    sha256: string;
    uploadedByUserId: string;
    uploadedAt: string;
    totalAwbs: number;
    duplicatesIgnored: number;
    invalidIgnored: number;
  };
  counts: {
    totalAwbs: number;
    scannedCount: number;
    pendingCount: number;
    acceptedCount: number;
    duplicateCount: number;
    invalidCount: number;
    unknownCount: number;
  };
  items: Array<{
    lineOrder: number;
    awb: string;
    status: "PENDING" | "SCANNED";
    firstScannedAt: string | null;
    firstScannedByUserId: string | null;
  }>;
  events: Array<{
    clientEventId: string;
    userId: string;
    awb: string;
    result: ScanResultType;
    reason: string;
    source: ScanSource;
    clientCapturedAt: string;
    serverRecordedAt: string;
  }>;
  exports: Array<{
    id: string;
    exportedByUserId: string;
    exportType: string;
    fileName: string;
    rowCount: number;
    exportedAt: string;
  }>;
}

export interface ManagedUserDto {
  id: string;
  userId: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  mustChangePassword?: boolean;
  createdByUserId?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface AuditLogDto {
  id: number;
  action: string;
  actorUserId: string | null;
  targetUserId: string | null;
  oldValue: unknown;
  newValue: unknown;
  ipAddress: string;
  createdAt: string;
}

export interface DeveloperDiagnosticsDto {
  appVersion: string;
  nodeVersion: string;
  nodeEnv: string;
  uptimeSeconds: number;
  database: { ok: boolean; latencyMs: number };
  storage: { driver: string; ok: boolean; detail: string };
  migrations: Array<{ version: string; appliedAt: string }>;
  counts: {
    usersTotal: number;
    usersActive: number;
    activeAuthSessions: number;
    manifestUploads: number;
    scanSessionsTotal: number;
    scanSessionsActive: number;
    scanEventsTotal: number;
    securityEventsTotal: number;
  };
  recentErrors: Array<{ time: string; route: string; message: string }>;
}

export interface SecurityEventDto {
  id: number;
  eventType: string;
  severity: "INFO" | "WARN" | "HIGH";
  attemptedUserId: string | null;
  actorUserId: string | null;
  ipAddress: string;
  userAgent: string;
  detail: unknown;
  createdAt: string;
}

export interface AppConfigEntryDto {
  key: string;
  value: unknown;
  updatedAt: string;
}

export interface AdminPortalAwbItemDto {
  manifestId: string;
  referenceId?: string;
  sessionId: string;
  sessionStatus: "ACTIVE" | "COMPLETED";
  portalNameSnapshot: string;
  portalCodeSnapshot: string;
  fileName: string;
  uploadedByUserId: string;
  uploadedAt: string;
  lineOrder: number;
  awb: string;
  status: "PENDING" | "SCANNED";
  firstScannedAt: string | null;
  firstScannedByUserId: string | null;
}

export interface AdminPortalAwbReportResponseDto {
  portal: {
    slotNumber: number;
    code: string;
    currentName: string;
    isActive: boolean;
  };
  date: string;
  stationTimezone: string;
  limit: number;
  offset: number;
  totalCount: number;
  summary: {
    sessionCount: number;
    totalAwbs: number;
    scannedCount: number;
    pendingCount: number;
  };
  items: AdminPortalAwbItemDto[];
}

export interface AdminPortalScanEventDto {
  id: number;
  referenceId?: string;
  clientEventId: string;
  scanSessionId: string;
  manifestId: string;
  portalSlot: number;
  portalNameSnapshot: string;
  portalCodeSnapshot: string;
  fileName: string;
  userId: string;
  awb: string;
  result: ScanResultType;
  reason: string;
  source: ScanSource;
  clientCapturedAt: string;
  serverRecordedAt: string;
}

export interface AdminPortalEventsReportResponseDto {
  portal: {
    slotNumber: number;
    code: string;
    currentName: string;
    isActive: boolean;
  };
  date: string;
  stationTimezone: string;
  limit: number;
  offset: number;
  totalCount: number;
  counts: {
    totalEvents: number;
    accepted: number;
    duplicate: number;
    invalid: number;
    unknown: number;
  };
  events: AdminPortalScanEventDto[];
}

export interface AdminOverviewResponseDto {
  mode: "full" | "date";
  date: string | null;
  stationTimezone: string;
  summary: {
    totalSessions: number;
    activeSessions: number;
    completedSessions: number;
    totalAwbs: number;
    scannedCount: number;
    pendingCount: number;
    acceptedCount: number;
    duplicateCount: number;
    invalidCount: number;
    unknownCount: number;
  };
  portals: AdminPortalFolderDto[];
  sessions: AdminDailySessionDto[];
  taskHistory: TaskOutcomeEventDto[];
}
