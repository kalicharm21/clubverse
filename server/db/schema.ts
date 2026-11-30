import {sql} from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type {CoreMemberPermission} from '../../shared/constants/permissions.ts';
import type {
  EventEligibilityRules,
  EventReportHistoryEntry,
  FormAnswerValue,
  FormField,
  FormFieldValidationRules,
} from '../../shared/types/domain.ts';

// 1. users
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    authUserId: uuid('auth_user_id').notNull().unique(),
    email: text('email').notNull().unique(),
    normalizedEmail: text('normalized_email').notNull().unique(),
    displayName: text('display_name').notNull(),
    department: text('department').notNull().default('Computer Science & Engineering'),
    yearOfStudy: text('year_of_study').notNull().default('Undergraduate'),
    studentId: text('student_id').unique(),
    avatarUrl: text('avatar_url'),
    globalRole: text('global_role').notNull().default('user'),
    accountStatus: text('account_status').notNull().default('active'),
    emailVerifiedAt: timestamp('email_verified_at', {withTimezone: true}),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    index('idx_users_normalized_email').on(table.normalizedEmail),
    index('idx_users_status').on(table.accountStatus),
    check('chk_users_global_role', sql`${table.globalRole} IN ('user', 'super_admin')`),
    check(
      'chk_users_account_status',
      sql`${table.accountStatus} IN ('active', 'suspended', 'disabled')`,
    ),
  ],
);

// 2. clubs
export const clubs = pgTable(
  'clubs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull().unique(),
    slug: text('slug').notNull().unique(),
    clubType: text('club_type').notNull().default('tech'),
    category: text('category').notNull(),
    tagline: text('tagline').notNull().default(''),
    description: text('description').notNull(),
    logoUrl: text('logo_url').notNull().default(''),
    contactEmail: text('contact_email').notNull().default(''),
    foundedYear: integer('founded_year').notNull().default(2024),
    meetingSchedule: text('meeting_schedule').notNull().default(''),
    websiteUrl: text('website_url').notNull().default(''),
    linkedinUrl: text('linkedin_url').notNull().default(''),
    instagramUrl: text('instagram_url').notNull().default(''),
    status: text('status').notNull().default('pending'),
    followerCount: integer('follower_count').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, {onDelete: 'set null'}),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    index('idx_clubs_status_category').on(table.status, table.category),
    index('idx_clubs_status_followers').on(table.status, table.followerCount),
    index('idx_clubs_status_type_followers').on(table.status, table.clubType, table.followerCount),
    check(
      'chk_clubs_club_type',
      sql`${table.clubType} IN ('tech', 'non_tech')`,
    ),
    check(
      'chk_clubs_status',
      sql`${table.status} IN ('pending', 'pending_review', 'active', 'inactive', 'suspended')`,
    ),
    check('chk_clubs_follower_count', sql`${table.followerCount} >= 0`),
  ],
);

// 3. club_memberships (Phase 4 hierarchy: president, vice_president, core_member)
export const clubMemberships = pgTable(
  'club_memberships',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    clubId: uuid('club_id')
      .notNull()
      .references(() => clubs.id, {onDelete: 'cascade'}),
    membershipRole: text('membership_role').notNull(),
    title: text('title').notNull().default('Officer'),
    permissions: jsonb('permissions').$type<CoreMemberPermission[]>().notNull().default([]),
    assignedTasks: jsonb('assigned_tasks').$type<string[]>().notNull().default([]),
    status: text('status').notNull().default('active'),
    assignedBy: uuid('assigned_by').references(() => users.id, {onDelete: 'set null'}),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_club_memberships_user_club').on(table.userId, table.clubId),
    uniqueIndex('uq_club_memberships_active_president')
      .on(table.clubId)
      .where(sql`${table.membershipRole} = 'president' AND ${table.status} = 'active'`),
    uniqueIndex('uq_club_memberships_active_vp')
      .on(table.clubId)
      .where(sql`${table.membershipRole} = 'vice_president' AND ${table.status} = 'active'`),
    index('idx_club_memberships_user').on(table.userId),
    index('idx_club_memberships_club').on(table.clubId),
    index('idx_club_memberships_club_role_status').on(
      table.clubId,
      table.membershipRole,
      table.status,
    ),
    check(
      'chk_club_memberships_role',
      sql`${table.membershipRole} IN ('president', 'vice_president', 'core_member')`,
    ),
    check('chk_club_memberships_status', sql`${table.status} IN ('active', 'inactive')`),
  ],
);

// 3b. club_invitations (Secure tokenized & in-app Student Invitation Centre)
export const clubInvitations = pgTable(
  'club_invitations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    clubId: uuid('club_id')
      .notNull()
      .references(() => clubs.id, {onDelete: 'cascade'}),
    inviterUserId: uuid('inviter_user_id').references(() => users.id, {onDelete: 'set null'}),
    inviteeEmail: text('invitee_email').notNull(),
    normalizedEmail: text('normalized_email').notNull(),
    intendedRole: text('intended_role').notNull(),
    title: text('title').notNull().default('Member'),
    personalMessage: text('personal_message').notNull().default(''),
    permissions: jsonb('permissions').$type<CoreMemberPermission[]>().notNull().default([]),
    tokenHash: text('token_hash').notNull().unique(),
    status: text('status').notNull().default('pending'),
    deliveryMode: text('delivery_mode').notNull().default('test_adapter'),
    expiresAt: timestamp('expires_at', {withTimezone: true}).notNull(),
    acceptedAt: timestamp('accepted_at', {withTimezone: true}),
    acceptedUserId: uuid('accepted_user_id').references(() => users.id, {onDelete: 'set null'}),
    declinedAt: timestamp('declined_at', {withTimezone: true}),
    revokedAt: timestamp('revoked_at', {withTimezone: true}),
    revokedBy: uuid('revoked_by').references(() => users.id, {onDelete: 'set null'}),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    index('idx_club_invitations_club_status').on(table.clubId, table.status),
    index('idx_club_invitations_email_status').on(table.normalizedEmail, table.status),
    index('idx_club_invitations_expires_at').on(table.expiresAt),
    check(
      'chk_club_invitations_role',
      sql`${table.intendedRole} IN ('president', 'vice_president', 'core_member')`,
    ),
    check(
      'chk_club_invitations_status',
      sql`${table.status} IN ('pending', 'accepted', 'declined', 'expired', 'revoked')`,
    ),
  ],
);

// 4. club_follows
export const clubFollows = pgTable(
  'club_follows',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    clubId: uuid('club_id')
      .notNull()
      .references(() => clubs.id, {onDelete: 'cascade'}),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_club_follows_user_club').on(table.userId, table.clubId),
    index('idx_club_follows_user').on(table.userId),
    index('idx_club_follows_club').on(table.clubId),
  ],
);

// 5. events (No event gallery table or column)
export const events = pgTable(
  'events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    clubId: uuid('club_id')
      .notNull()
      .references(() => clubs.id, {onDelete: 'cascade'}),
    title: text('title').notNull(),
    slug: text('slug').notNull(),
    category: text('category').notNull(),
    description: text('description').notNull(),
    venue: text('venue').notNull(),
    startsAt: timestamp('starts_at', {withTimezone: true}).notNull(),
    endsAt: timestamp('ends_at', {withTimezone: true}).notNull(),
    registrationOpensAt: timestamp('registration_opens_at', {withTimezone: true}),
    registrationDeadline: timestamp('registration_deadline', {withTimezone: true}).notNull(),
    capacity: integer('capacity').notNull(),
    registeredCount: integer('registered_count').notNull().default(0),
    isPaid: boolean('is_paid').notNull().default(false),
    feeAmount: numeric('fee_amount', {precision: 10, scale: 2}).notNull().default('0.00'),
    feeMinorUnits: integer('fee_minor_units').notNull().default(0),
    eligibilityRules: jsonb('eligibility_rules').$type<EventEligibilityRules>().notNull().default({}),
    bannerUrl: text('banner_url').notNull().default(''),
    status: text('status').notNull().default('draft'),
    createdBy: uuid('created_by').references(() => users.id, {onDelete: 'set null'}),
    publishedAt: timestamp('published_at', {withTimezone: true}),
    ticketsReleasedAt: timestamp('tickets_released_at', {withTimezone: true}),
    ticketsReleasedBy: uuid('tickets_released_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    index('idx_events_club_status').on(table.clubId, table.status),
    index('idx_events_starts_at').on(table.startsAt),
    index('idx_events_status_starts').on(table.status, table.startsAt),
    index('idx_events_club_status_starts').on(table.clubId, table.status, table.startsAt),
    check(
      'chk_events_status',
      sql`${table.status} IN ('draft', 'published', 'registration_open', 'registration_closed', 'completed', 'cancelled')`,
    ),
    check('chk_events_capacity', sql`${table.capacity} > 0`),
    check('chk_events_registered_count', sql`${table.registeredCount} >= 0`),
    check('chk_events_fee_amount', sql`${table.feeAmount} >= 0`),
    check('chk_events_fee_minor_units', sql`${table.feeMinorUnits} >= 0`),
    check('chk_events_dates', sql`${table.endsAt} > ${table.startsAt}`),
  ],
);

// 6. event_forms
export const eventForms = pgTable(
  'event_forms',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: uuid('event_id')
      .notNull()
      .unique()
      .references(() => events.id, {onDelete: 'cascade'}),
    version: integer('version').notNull().default(1),
    publishedVersion: integer('published_version').notNull().default(0),
    status: text('status').notNull().default('draft'),
    title: text('title').notNull().default('Event Registration Form'),
    description: text('description').default(''),
    updatedBy: uuid('updated_by').references(() => users.id, {onDelete: 'set null'}),
    updatedAt: timestamp('updated_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    check('chk_event_forms_status', sql`${table.status} IN ('draft', 'published')`),
  ],
);

// 7. form_fields
export const formFields = pgTable(
  'form_fields',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    formId: uuid('form_id')
      .notNull()
      .references(() => eventForms.id, {onDelete: 'cascade'}),
    fieldKey: text('field_key').notNull(),
    label: text('label').notNull(),
    description: text('description').notNull().default(''),
    fieldType: text('field_type').notNull(),
    placeholder: text('placeholder'),
    required: boolean('required').notNull().default(false),
    options: jsonb('options').$type<string[]>().notNull().default([]),
    validationRules: jsonb('validation_rules').$type<FormFieldValidationRules>().notNull().default({}),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    uniqueIndex('uq_form_fields_form_key').on(table.formId, table.fieldKey),
    index('idx_form_fields_form_order').on(table.formId, table.sortOrder),
    check(
      'chk_form_fields_type',
      sql`${table.fieldType} IN ('text', 'textarea', 'email', 'phone', 'number', 'select', 'radio', 'checkboxes', 'checkbox', 'url')`,
    ),
  ],
);

// 7b. event_form_versions (Immutable published form snapshots referenced by registrations)
export const eventFormVersions = pgTable(
  'event_form_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    formId: uuid('form_id')
      .notNull()
      .references(() => eventForms.id, {onDelete: 'cascade'}),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, {onDelete: 'cascade'}),
    version: integer('version').notNull(),
    title: text('title').notNull().default('Event Registration Form'),
    description: text('description').notNull().default(''),
    schemaSnapshot: jsonb('schema_snapshot').$type<FormField[]>().notNull(),
    publishedBy: uuid('published_by').references(() => users.id, {onDelete: 'set null'}),
    publishedAt: timestamp('published_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_event_form_versions_event_version').on(table.eventId, table.version),
    index('idx_event_form_versions_form').on(table.formId),
  ],
);

// 8. registrations
export const registrations = pgTable(
  'registrations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, {onDelete: 'cascade'}),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    formVersion: integer('form_version').notNull().default(1),
    formVersionId: uuid('form_version_id').references(() => eventFormVersions.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull().default('confirmed'),
    answers: jsonb('answers').$type<Record<string, FormAnswerValue>>().notNull().default({}),
    qrToken: text('qr_token').notNull().unique(),
    qrTokenHash: text('qr_token_hash').notNull().unique(),
    cancelledAt: timestamp('cancelled_at', {withTimezone: true}),
    submittedAt: timestamp('submitted_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_registrations_event_user').on(table.eventId, table.userId),
    index('idx_registrations_user').on(table.userId),
    index('idx_registrations_qr_token').on(table.qrToken),
    index('idx_registrations_qr_token_hash').on(table.qrTokenHash),
    index('idx_registrations_event_status_submitted').on(
      table.eventId,
      table.status,
      table.submittedAt,
    ),
    index('idx_registrations_user_submitted').on(table.userId, table.submittedAt),
    check(
      'chk_registrations_status',
      sql`${table.status} IN ('pending', 'confirmed', 'waitlisted', 'cancelled', 'attended')`,
    ),
  ],
);

// 8b. tickets (Controlled ticket release + hashed/sealed QR verification)
export const tickets = pgTable(
  'tickets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    registrationId: uuid('registration_id')
      .notNull()
      .unique()
      .references(() => registrations.id, {onDelete: 'cascade'}),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, {onDelete: 'cascade'}),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    ticketCode: text('ticket_code').notNull().unique(),
    tokenHash: text('token_hash').unique(),
    sealedToken: text('sealed_token'),
    status: text('status').notNull().default('not_released'),
    releasedBy: uuid('released_by').references(() => users.id, {onDelete: 'set null'}),
    releasedAt: timestamp('released_at', {withTimezone: true}),
    revokedBy: uuid('revoked_by').references(() => users.id, {onDelete: 'set null'}),
    revokedAt: timestamp('revoked_at', {withTimezone: true}),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    index('idx_tickets_event_status').on(table.eventId, table.status),
    index('idx_tickets_user').on(table.userId),
    index('idx_tickets_token_hash').on(table.tokenHash),
    check(
      'chk_tickets_status',
      sql`${table.status} IN ('not_released', 'released', 'revoked')`,
    ),
  ],
);

// 9. attendance_records
export const attendanceRecords = pgTable(
  'attendance_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    registrationId: uuid('registration_id')
      .notNull()
      .unique()
      .references(() => registrations.id, {onDelete: 'cascade'}),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, {onDelete: 'cascade'}),
    scannedBy: uuid('scanned_by').references(() => users.id, {onDelete: 'set null'}),
    scannedByName: text('scanned_by_name').notNull().default('Club Officer'),
    scanMethod: text('scan_method').notNull(),
    manualReason: text('manual_reason'),
    scannedAt: timestamp('scanned_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    index('idx_attendance_records_event').on(table.eventId),
    index('idx_attendance_records_event_scanned').on(table.eventId, table.scannedAt),
    check(
      'chk_attendance_scan_method',
      sql`${table.scanMethod} IN ('qr_scan', 'manual_override', 'manual')`,
    ),
  ],
);

// 10. event_reports (Structured post-event submission + review workflow)
export const eventReports = pgTable(
  'event_reports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: uuid('event_id')
      .notNull()
      .unique()
      .references(() => events.id, {onDelete: 'cascade'}),
    clubId: uuid('club_id')
      .notNull()
      .references(() => clubs.id, {onDelete: 'cascade'}),
    summary: text('summary').notNull(),
    objectives: text('objectives').notNull().default(''),
    actualEventDate: timestamp('actual_event_date', {withTimezone: true}),
    participationSummary: text('participation_summary').notNull().default(''),
    outcomes: text('outcomes').notNull().default(''),
    highlights: text('highlights').notNull(),
    challenges: text('challenges').notNull().default('None reported'),
    feedbackObservations: text('feedback_observations').notNull().default(''),
    evidenceUrl: text('evidence_url').notNull().default(''),
    actualAttendance: integer('actual_attendance').notNull(),
    registeredTotal: integer('registered_total').notNull().default(0),
    completionStatus: text('completion_status').notNull().default('completed'),
    status: text('status').notNull().default('submitted'),
    submittedBy: uuid('submitted_by').references(() => users.id, {onDelete: 'set null'}),
    submittedByName: text('submitted_by_name').notNull().default('Club Officer'),
    submittedAt: timestamp('submitted_at', {withTimezone: true}).defaultNow().notNull(),
    reviewedBy: uuid('reviewed_by').references(() => users.id, {onDelete: 'set null'}),
    reviewedByName: text('reviewed_by_name'),
    reviewedAt: timestamp('reviewed_at', {withTimezone: true}),
    reviewNotes: text('review_notes').notNull().default(''),
    history: jsonb('history').$type<EventReportHistoryEntry[]>().notNull().default([]),
    updatedBy: uuid('updated_by').references(() => users.id, {onDelete: 'set null'}),
    updatedAt: timestamp('updated_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    index('idx_event_reports_status').on(table.status),
    check('chk_event_reports_attendance', sql`${table.actualAttendance} >= 0`),
    check(
      'chk_event_reports_completion_status',
      sql`${table.completionStatus} IN ('completed', 'partial')`,
    ),
    check(
      'chk_event_reports_status',
      sql`${table.status} IN ('draft', 'submitted', 'under_review', 'changes_requested', 'approved', 'rejected')`,
    ),
  ],
);

// 11. finance_reports
export const financeReports = pgTable('finance_reports', {
  id: uuid('id').defaultRandom().primaryKey(),
  eventId: uuid('event_id')
    .notNull()
    .unique()
    .references(() => events.id, {onDelete: 'cascade'}),
  clubId: uuid('club_id')
    .notNull()
    .references(() => clubs.id, {onDelete: 'cascade'}),
  totalCollections: numeric('total_collections', {precision: 12, scale: 2})
    .notNull()
    .default('0.00'),
  totalExpenses: numeric('total_expenses', {precision: 12, scale: 2}).notNull().default('0.00'),
  netBalance: numeric('net_balance', {precision: 12, scale: 2}).notNull().default('0.00'),
  totalCollectionsMinorUnits: bigint('total_collections_minor_units', {mode: 'number'})
    .notNull()
    .default(0),
  totalExpensesMinorUnits: bigint('total_expenses_minor_units', {mode: 'number'})
    .notNull()
    .default(0),
  netBalanceMinorUnits: bigint('net_balance_minor_units', {mode: 'number'})
    .notNull()
    .default(0),
  notes: text('notes').notNull().default(''),
  submittedBy: uuid('submitted_by').references(() => users.id, {onDelete: 'set null'}),
  submittedByName: text('submitted_by_name').notNull().default('Club Officer'),
  submittedAt: timestamp('submitted_at', {withTimezone: true}).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', {withTimezone: true}).defaultNow().notNull(),
});

// 12. finance_line_items
export const financeLineItems = pgTable(
  'finance_line_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    financeReportId: uuid('finance_report_id')
      .notNull()
      .references(() => financeReports.id, {onDelete: 'cascade'}),
    itemType: text('item_type').notNull(),
    category: text('category').notNull(),
    description: text('description').notNull(),
    amount: numeric('amount', {precision: 12, scale: 2}).notNull(),
    notes: text('notes'),
    recordedAt: timestamp('recorded_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    index('idx_finance_line_items_report').on(table.financeReportId),
    check(
      'chk_finance_line_items_type',
      sql`${table.itemType} IN ('collection', 'expense', 'adjustment')`,
    ),
    check('chk_finance_line_items_amount', sql`${table.amount} >= 0`),
  ],
);

// 12b. finance_entries (Club & event-linked integer-paise income/expense ledger)
export const financeEntries = pgTable(
  'finance_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    clubId: uuid('club_id')
      .notNull()
      .references(() => clubs.id, {onDelete: 'cascade'}),
    eventId: uuid('event_id').references(() => events.id, {onDelete: 'set null'}),
    entryType: text('entry_type').notNull(),
    sourceOrCategory: text('source_or_category').notNull(),
    description: text('description').notNull(),
    amountMinorUnits: bigint('amount_minor_units', {mode: 'number'}).notNull(),
    transactionDate: timestamp('transaction_date', {withTimezone: true}).notNull(),
    vendorOrRecipient: text('vendor_recipient').notNull().default(''),
    receiptUrl: text('receipt_url').notNull().default(''),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by').references(() => users.id, {onDelete: 'set null'}),
    createdByName: text('created_by_name').notNull().default('Club Officer'),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    index('idx_finance_entries_club_date').on(table.clubId, table.transactionDate),
    index('idx_finance_entries_event').on(table.eventId),
    check('chk_finance_entries_type', sql`${table.entryType} IN ('income', 'expense')`),
    check('chk_finance_entries_amount_minor_units', sql`${table.amountMinorUnits} >= 0`),
  ],
);

// 13. notifications
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    type: text('type').notNull(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    link: text('link'),
    dedupeKey: text('dedupe_key'),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    index('idx_notifications_user_read_created').on(table.userId, table.isRead, table.createdAt),
    uniqueIndex('uq_notifications_user_dedupe_key')
      .on(table.userId, table.dedupeKey)
      .where(sql`${table.dedupeKey} IS NOT NULL`),
  ],
);

// 14. audit_logs (Append-only)
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorUserId: uuid('actor_user_id').references(() => users.id, {onDelete: 'set null'}),
    actorName: text('actor_name').notNull().default('System'),
    actorContext: text('actor_context').notNull().default('System'),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    targetLabel: text('target_label').notNull().default(''),
    requestId: text('request_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [index('idx_audit_logs_created_at').on(table.createdAt)],
);

// 15. system_settings
export const systemSettings = pgTable('system_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<Record<string, unknown>>().notNull(),
  updatedBy: uuid('updated_by').references(() => users.id, {onDelete: 'set null'}),
  updatedAt: timestamp('updated_at', {withTimezone: true}).defaultNow().notNull(),
});

// 16. hall_of_fame_snapshots
export const hallOfFameSnapshots = pgTable(
  'hall_of_fame_snapshots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    clubId: uuid('club_id')
      .notNull()
      .references(() => clubs.id, {onDelete: 'cascade'}),
    rank: integer('rank').notNull(),
    followerCount: integer('follower_count').notNull(),
    capturedAt: timestamp('captured_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [index('idx_hof_snapshots_captured_rank').on(table.capturedAt, table.rank)],
);

// 17. auth_sessions
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
    lastSeenAt: timestamp('last_seen_at', {withTimezone: true}).defaultNow().notNull(),
    revokedAt: timestamp('revoked_at', {withTimezone: true}),
  },
  (table) => [index('idx_auth_sessions_user_seen').on(table.userId, table.lastSeenAt)],
);

// 18. announcements (24-hour expiring institution-wide & event-registrant announcements)
export const announcements = pgTable(
  'announcements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    publisherId: uuid('publisher_id')
      .notNull()
      .references(() => users.id, {onDelete: 'restrict'}),
    publisherName: text('publisher_name').notNull(),
    publisherRole: text('publisher_role').notNull(),
    audienceType: text('audience_type').notNull(),
    clubId: uuid('club_id').references(() => clubs.id, {onDelete: 'set null'}),
    eventId: uuid('event_id').references(() => events.id, {onDelete: 'set null'}),
    title: text('title').notNull(),
    bodySanitized: text('body_sanitized').notNull(),
    priority: text('priority').notNull().default('normal'),
    isPinned: boolean('is_pinned').notNull().default(false),
    status: text('status').notNull().default('draft'),
    publishedAt: timestamp('published_at', {withTimezone: true}),
    expiresAt: timestamp('expires_at', {withTimezone: true}),
    deletedAt: timestamp('deleted_at', {withTimezone: true}),
    deletedBy: uuid('deleted_by').references(() => users.id, {onDelete: 'set null'}),
    deleteReason: text('delete_reason').notNull().default(''),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    index('idx_announcements_active_feed')
      .on(table.status, table.expiresAt, table.isPinned, table.publishedAt)
      .where(sql`${table.status} = 'published'`),
    index('idx_announcements_event_active')
      .on(table.eventId, table.status, table.expiresAt)
      .where(sql`${table.eventId} IS NOT NULL`),
    index('idx_announcements_club_created')
      .on(table.clubId, table.createdAt)
      .where(sql`${table.clubId} IS NOT NULL`),
    check(
      'chk_announcements_audience_type',
      sql`${table.audienceType} IN ('all_students', 'event_registrants')`,
    ),
    check(
      'chk_announcements_priority',
      sql`${table.priority} IN ('normal', 'high', 'urgent')`,
    ),
    check(
      'chk_announcements_status',
      sql`${table.status} IN ('draft', 'published', 'unpublished', 'archived', 'expired', 'deleted')`,
    ),
    check(
      'chk_announcements_event_audience_ref',
      sql`(${table.audienceType} = 'all_students' AND ${table.eventId} IS NULL) OR (${table.audienceType} = 'event_registrants' AND ${table.eventId} IS NOT NULL)`,
    ),
    check(
      'chk_announcements_24h_expiry',
      sql`${table.publishedAt} IS NULL OR ${table.expiresAt} = ${table.publishedAt} + INTERVAL '24 hours'`,
    ),
  ],
);

// 19. announcement_read_receipts
export const announcementReadReceipts = pgTable(
  'announcement_read_receipts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    announcementId: uuid('announcement_id')
      .notNull()
      .references(() => announcements.id, {onDelete: 'cascade'}),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    readAt: timestamp('read_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_announcement_read_receipt').on(table.announcementId, table.userId),
    index('idx_announcement_read_receipts_user').on(table.userId, table.readAt),
  ],
);

// 20. notification_preferences
export const notificationPreferences = pgTable('notification_preferences', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, {onDelete: 'cascade'}),
  inAppAnnouncements: boolean('in_app_announcements').notNull().default(true),
  inAppInvitations: boolean('in_app_invitations').notNull().default(true),
  pushAnnouncements: boolean('push_announcements').notNull().default(true),
  pushInvitations: boolean('push_invitations').notNull().default(true),
  updatedAt: timestamp('updated_at', {withTimezone: true}).defaultNow().notNull(),
});

// 21. push_subscriptions
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent').notNull().default(''),
    isActive: boolean('is_active').notNull().default(true),
    lastDeliveredAt: timestamp('last_delivered_at', {withTimezone: true}),
    revokedAt: timestamp('revoked_at', {withTimezone: true}),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    index('idx_push_subscriptions_user_active')
      .on(table.userId, table.isActive)
      .where(sql`${table.isActive} = true`),
  ],
);

// 22. notification_outbox (Keyset-batched, lock-safe background delivery queue)
export const notificationOutbox = pgTable(
  'notification_outbox',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    kind: text('kind').notNull(),
    entityId: uuid('entity_id').notNull(),
    audienceType: text('audience_type').notNull(),
    eventId: uuid('event_id').references(() => events.id, {onDelete: 'set null'}),
    status: text('status').notNull().default('pending'),
    cursorUserId: uuid('cursor_user_id'),
    processedCount: integer('processed_count').notNull().default(0),
    attemptCount: integer('attempt_count').notNull().default(0),
    nextRetryAt: timestamp('next_retry_at', {withTimezone: true}).defaultNow().notNull(),
    lastError: text('last_error').notNull().default(''),
    completedAt: timestamp('completed_at', {withTimezone: true}),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
  },
  (table) => [
    index('idx_notification_outbox_poll')
      .on(table.status, table.nextRetryAt)
      .where(sql`${table.status} IN ('pending', 'processing')`),
    index('idx_notification_outbox_entity').on(table.entityId, table.status),
    check(
      'chk_notification_outbox_status',
      sql`${table.status} IN ('pending', 'processing', 'completed', 'cancelled', 'failed')`,
    ),
  ],
);