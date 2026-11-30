import type {
  AdminAnalyticsResponse,
  AdminDashboardStats,
  AnnouncementAudiencePreview,
  AnnouncementAudienceType,
  AnnouncementItem,
  AnnouncementPriority,
  AttendanceRecord,
  AttendanceSummary,
  AuditLogEntry,
  Club,
  ClubDetail,
  ClubFollow,
  ClubInvitation,
  ClubMembership,
  ClubRole,
  ClubStatus,
  CoreMemberPermission,
  EventFormVersion,
  EventItem,
  EventReport,
  EventStatus,
  FinanceEntry,
  FinanceEntryType,
  FinanceSummaryResponse,
  FinancialReport,
  FormAnswerValue,
  FormField,
  HallOfFameEntry,
  NotificationItem,
  NotificationPreferences,
  PaginatedResult,
  PushSubscriptionStatus,
  Registration,
  RegistrationForm,
  SystemSettings,
  TicketRecord,
  TicketReleaseSummary,
  UserAccount,
} from '../../shared/types/domain.ts';

export interface ResolvedAuthContext {
  user: UserAccount;
  memberships: ClubMembership[];
  followedClubIds: string[];
}

export interface OutboxBatchResult {
  jobId: string | null;
  processedInBatch: number;
  hasMore: boolean;
  pushTargets: Array<{
    subscriptionId: string;
    userId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    title: string;
    body: string;
    link: string;
  }>;
}

export interface DataAdapter {
  // Adapter Lifecycle & Readiness
  getPersistenceMode(): 'in_memory_demo' | 'postgres';
  checkReadiness(): Promise<{
    ready: boolean;
    latencyMs: number;
    persistence: string;
    error?: string;
  }>;

  // Auth & Users
  getUserById(userId: string): Promise<UserAccount | null>;
  getUserByEmail(email: string): Promise<UserAccount | null>;
  provisionAuthenticatedUser(input: {
    authUserId: string;
    email: string;
    name?: string;
    department?: string;
    yearOfStudy?: string;
    emailVerified: boolean;
    isBootstrapSuperAdmin: boolean;
  }): Promise<UserAccount>;
  resolveAuthenticatedContext?(input: {
    authUserId: string;
    email: string;
    name?: string;
    department?: string;
    yearOfStudy?: string;
    emailVerified: boolean;
    isBootstrapSuperAdmin: boolean;
  }): Promise<ResolvedAuthContext>;
  recordAuthSession?(input: {
    userId: string;
    ipHash?: string;
    userAgent?: string;
  }): Promise<void>;
  listUsers(): Promise<UserAccount[]>;
  updateUserProfile(
    userId: string,
    updates: Partial<Pick<UserAccount, 'name' | 'department' | 'yearOfStudy'>>,
  ): Promise<UserAccount | null>;
  updateUserStatus(userId: string, status: 'active' | 'suspended'): Promise<UserAccount | null>;
  createDemoUser(input: {
    name: string;
    email: string;
    department: string;
    yearOfStudy: string;
  }): Promise<UserAccount>;

  // Clubs
  listClubs(filters?: {
    search?: string;
    category?: string;
    clubType?: Club['clubType'];
    status?: ClubStatus;
    includeAllStatuses?: boolean;
    sortBy?: 'followers' | 'name' | 'events';
    page?: number;
    pageSize?: number;
  }): Promise<Club[]>;
  listClubsPaginated?(filters?: {
    search?: string;
    category?: string;
    clubType?: Club['clubType'];
    status?: ClubStatus;
    includeAllStatuses?: boolean;
    sortBy?: 'followers' | 'name' | 'events';
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResult<Club>>;
  getClubDetail(clubId: string, viewerUserId?: string): Promise<ClubDetail | null>;
  createClub(input: {
    name: string;
    slug?: string;
    clubType?: Club['clubType'];
    category: Club['category'];
    tagline: string;
    description: string;
    meetingSchedule: string;
    contactEmail: string;
    websiteUrl?: string;
    linkedinUrl?: string;
    instagramUrl?: string;
    foundedYear?: number;
    status?: ClubStatus;
    createdByUserId?: string;
  }): Promise<Club>;
  updateClub(clubId: string, updates: Partial<Club>): Promise<Club | null>;
  updateClubStatus(clubId: string, status: ClubStatus): Promise<Club | null>;

  // Memberships, Leadership, Invitations & Following
  getMembershipsForUser(userId: string): Promise<ClubMembership[]>;
  getClubMemberships(clubId: string): Promise<ClubMembership[]>;
  listAllMemberships(): Promise<ClubMembership[]>;
  upsertClubMembership(input: {
    clubId: string;
    userId: string;
    role: ClubMembership['role'];
    title: string;
    permissions: CoreMemberPermission[];
    assignedByUserId?: string;
    strictInsert?: boolean;
  }): Promise<ClubMembership>;
  updateMembershipPermissions(
    clubId: string,
    membershipId: string,
    updates: {
      role?: ClubMembership['role'];
      title?: string;
      permissions?: CoreMemberPermission[];
    },
  ): Promise<ClubMembership | null>;
  removeClubMembership(clubId: string, membershipId: string): Promise<boolean>;

  assignClubLeadership(input: {
    clubId: string;
    email: string;
    role: 'president' | 'vice_president';
    title?: string;
    personalMessage?: string;
    replaceExisting?: boolean;
    sendInvitation?: boolean;
    actorUserId: string;
  }): Promise<{
    mode: 'assigned' | 'invited';
    membership?: ClubMembership;
    invitation?: ClubInvitation;
    replacedUserId?: string | null;
  }>;
  createClubInvitation(input: {
    clubId: string;
    email: string;
    role: ClubRole;
    title?: string;
    personalMessage?: string;
    permissions: CoreMemberPermission[];
    inviterUserId: string;
    replaceExisting?: boolean;
  }): Promise<ClubInvitation>;
  listClubInvitations(clubId: string): Promise<ClubInvitation[]>;
  listInvitationsForEmail(email: string): Promise<ClubInvitation[]>;
  resendClubInvitation(
    clubId: string,
    invitationId: string,
    actorUserId: string,
  ): Promise<ClubInvitation>;
  revokeClubInvitation(
    clubId: string,
    invitationId: string,
    actorUserId: string,
  ): Promise<ClubInvitation | null>;
  previewInvitation(token: string): Promise<{
    invitation: ClubInvitation;
    clubName: string;
    clubSlug: string;
    hasExistingAccount: boolean;
  }>;
  acceptInvitation(input: {
    token: string;
    authUserId: string;
    email: string;
    name?: string;
    department?: string;
    yearOfStudy?: string;
    emailVerified: boolean;
    isBootstrapSuperAdmin: boolean;
  }): Promise<{
    invitation: ClubInvitation;
    membership: ClubMembership;
    user: UserAccount;
  }>;
  acceptInvitationById(input: {
    invitationId: string;
    userId: string;
    email: string;
    name?: string;
    department?: string;
    yearOfStudy?: string;
    emailVerified: boolean;
    isBootstrapSuperAdmin: boolean;
  }): Promise<{
    invitation: ClubInvitation;
    membership: ClubMembership;
    user: UserAccount;
  }>;
  declineInvitationById(input: {
    invitationId: string;
    userId: string;
    email: string;
    userName: string;
  }): Promise<ClubInvitation>;

  getFollowsForUser(userId: string): Promise<ClubFollow[]>;
  followClub(userId: string, clubId: string): Promise<ClubFollow>;
  unfollowClub(userId: string, clubId: string): Promise<boolean>;

  // Hall of Fame
  getHallOfFame(): Promise<HallOfFameEntry[]>;

  // Events
  listEvents(filters?: {
    search?: string;
    category?: string;
    clubId?: string;
    status?: string;
    upcomingOnly?: boolean;
    page?: number;
    pageSize?: number;
  }): Promise<EventItem[]>;
  listEventsPaginated?(filters?: {
    search?: string;
    category?: string;
    clubId?: string;
    status?: string;
    upcomingOnly?: boolean;
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResult<EventItem>>;
  getEventById(eventId: string): Promise<EventItem | null>;
  createEvent(
    clubId: string,
    input: Omit<
      EventItem,
      | 'id'
      | 'clubId'
      | 'clubName'
      | 'registeredCount'
      | 'attendedCount'
      | 'status'
      | 'bannerUrl'
      | 'createdAt'
      | 'updatedAt'
    >,
  ): Promise<EventItem>;
  updateEvent(eventId: string, updates: Partial<EventItem>): Promise<EventItem | null>;
  publishEvent(eventId: string): Promise<EventItem | null>;
  updateEventLifecycle?(eventId: string, targetStatus: EventStatus): Promise<EventItem | null>;

  // Forms & Immutable Snapshots
  getRegistrationForm(eventId: string): Promise<RegistrationForm>;
  upsertRegistrationForm(
    eventId: string,
    fields: FormField[],
    meta?: {title?: string; description?: string; updatedBy?: string},
  ): Promise<RegistrationForm>;
  publishRegistrationForm?(eventId: string, publishedBy?: string): Promise<EventFormVersion>;
  getPublishedFormVersion?(eventId: string, version?: number): Promise<EventFormVersion | null>;

  // Registrations & Waitlist
  createRegistration(input: {
    eventId: string;
    studentId: string;
    studentName: string;
    studentEmail: string;
    answers: Record<string, FormAnswerValue>;
    qrToken: string;
    formVersion?: number;
    formVersionId?: string | null;
  }): Promise<Registration>;
  cancelRegistration?(
    eventId: string,
    studentId: string,
    registrationId?: string,
  ): Promise<{cancelled: Registration; promotedUserId?: string | null; promotedRegistrationId?: string | null}>;
  listRegistrationsForEvent(eventId: string): Promise<Registration[]>;
  listRegistrationsForEventPaginated?(
    eventId: string,
    opts?: {page?: number; pageSize?: number; search?: string; status?: string},
  ): Promise<PaginatedResult<Registration>>;
  listRegistrationsForStudent(studentId: string): Promise<Registration[]>;
  getRegistrationById(registrationId: string): Promise<Registration | null>;
  getRegistrationByQrToken(eventId: string, qrToken: string): Promise<Registration | null>;

  // Tickets (Controlled Batch Release)
  releaseEventTickets(
    eventId: string,
    actor: {id: string; name: string},
  ): Promise<TicketReleaseSummary>;
  listEventTickets(eventId: string): Promise<TicketRecord[]>;
  listStudentTickets(userId: string): Promise<TicketRecord[]>;
  getTicketById(ticketId: string): Promise<TicketRecord | null>;
  revokeTicket(
    ticketId: string,
    actor: {id: string; name: string},
    reason?: string,
  ): Promise<TicketRecord | null>;

  // Attendance
  recordAttendance(input: {
    eventId: string;
    registrationId: string;
    studentId: string;
    studentName: string;
    studentCode: string;
    qrToken: string;
    method: 'qr_scan' | 'manual_override';
    manualReason?: string;
    checkedInBy: string;
    scannedByUserId?: string;
  }): Promise<AttendanceRecord>;
  listAttendanceForEvent(eventId: string): Promise<AttendanceRecord[]>;
  listAttendanceForEventPaginated?(
    eventId: string,
    opts?: {page?: number; pageSize?: number; search?: string},
  ): Promise<PaginatedResult<AttendanceRecord>>;
  getAttendanceSummary(eventId: string): Promise<AttendanceSummary>;

  // Reports & Finance
  upsertEventReport(
    report: Omit<EventReport, 'id' | 'submittedAt'> & {actorRole?: string},
  ): Promise<EventReport>;
  reviewEventReport(
    reportId: string,
    actor: {id: string; name: string},
    input: {
      status: 'under_review' | 'changes_requested' | 'approved' | 'rejected';
      reviewNotes: string;
    },
  ): Promise<EventReport>;
  getEventReport(eventId: string): Promise<EventReport | null>;
  listAllEventReports(): Promise<EventReport[]>;

  upsertFinancialReport(
    report: Omit<FinancialReport, 'id' | 'submittedAt'>,
  ): Promise<FinancialReport>;
  getFinancialReport(eventId: string): Promise<FinancialReport | null>;
  listAllFinancialReports(): Promise<FinancialReport[]>;
  createFinanceEntry(input: {
    clubId: string;
    eventId?: string | null;
    entryType: FinanceEntryType;
    sourceOrCategory: string;
    description: string;
    amountMinorUnits: number;
    transactionDate: string;
    vendorOrRecipient: string;
    receiptUrl?: string;
    notes?: string;
    createdBy: string;
    createdByName: string;
  }): Promise<FinanceEntry>;
  deleteFinanceEntry(clubId: string, entryId: string): Promise<boolean>;
  getFinanceSummary(filters?: {
    clubId?: string;
    eventId?: string;
  }): Promise<FinanceSummaryResponse>;

  // Announcements, 24-Hour Expiry & Outbox
  previewAnnouncementAudience(input: {
    audienceType: AnnouncementAudienceType;
    clubId?: string | null;
    eventId?: string | null;
  }): Promise<AnnouncementAudiencePreview>;
  createAnnouncement(input: {
    publisherId: string;
    publisherName: string;
    publisherRole: string;
    audienceType: AnnouncementAudienceType;
    clubId?: string | null;
    eventId?: string | null;
    title: string;
    bodySanitized: string;
    priority: AnnouncementPriority;
    isPinned: boolean;
    publishNow: boolean;
  }): Promise<AnnouncementItem>;
  updateAnnouncement(
    announcementId: string,
    updates: {
      title?: string;
      bodySanitized?: string;
      priority?: AnnouncementPriority;
      isPinned?: boolean;
      notifyStudents?: boolean;
    },
  ): Promise<AnnouncementItem | null>;
  publishAnnouncement(announcementId: string): Promise<AnnouncementItem | null>;
  unpublishAnnouncement(announcementId: string): Promise<AnnouncementItem | null>;
  archiveAnnouncement(announcementId: string): Promise<AnnouncementItem | null>;
  deleteAnnouncement(
    announcementId: string,
    actorUserId: string,
    reason?: string,
  ): Promise<AnnouncementItem | null>;
  getAnnouncementByIdRaw(announcementId: string): Promise<AnnouncementItem | null>;
  listPublisherAnnouncements(filters?: {
    clubId?: string;
    eventId?: string;
    includeDeleted?: boolean;
  }): Promise<AnnouncementItem[]>;
  listStudentAnnouncementsFeed(
    userId: string,
    filters?: {
      filter?: 'all' | 'unread' | 'all_students' | 'event_registrants';
      eventId?: string;
      cursor?: string;
      limit?: number;
    },
  ): Promise<{items: AnnouncementItem[]; nextCursor: string | null; unreadCount: number}>;
  getStudentAnnouncementDetail(
    userId: string,
    announcementId: string,
  ): Promise<AnnouncementItem | null>;
  markAnnouncementRead(userId: string, announcementId: string): Promise<void>;
  cleanupExpiredAnnouncements(batchSize?: number): Promise<number>;
  processNextOutboxBatch(batchSize?: number): Promise<OutboxBatchResult>;

  // Notifications, Preferences & PWA Push
  listNotificationsForUser(userId: string): Promise<NotificationItem[]>;
  markNotificationRead(userId: string, notificationId: string): Promise<NotificationItem | null>;
  markAllNotificationsRead(userId: string): Promise<void>;
  createNotification(input: Omit<NotificationItem, 'id' | 'createdAt' | 'read'>): Promise<NotificationItem>;
  getNotificationPreferences(userId: string): Promise<NotificationPreferences>;
  updateNotificationPreferences(
    userId: string,
    updates: Partial<
      Pick<
        NotificationPreferences,
        'inAppAnnouncements' | 'inAppInvitations' | 'pushAnnouncements' | 'pushInvitations'
      >
    >,
  ): Promise<NotificationPreferences>;
  upsertPushSubscription(input: {
    userId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent?: string;
  }): Promise<void>;
  removePushSubscription(userId: string, endpoint?: string): Promise<void>;
  getPushSubscriptionStatus(
    userId: string,
    vapidPublicKey: string | null,
  ): Promise<PushSubscriptionStatus>;
  deactivatePushSubscriptionById(subscriptionId: string): Promise<void>;

  // Admin & Audit
  getAdminDashboardStats(): Promise<AdminDashboardStats>;
  getAdminAnalytics(): Promise<AdminAnalyticsResponse>;
  listAuditLogs(): Promise<AuditLogEntry[]>;
  appendAuditLog(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): Promise<AuditLogEntry>;
  getSystemSettings(): Promise<SystemSettings>;
  updateSystemSettings(updates: Partial<SystemSettings>): Promise<SystemSettings>;
}