import {and, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql} from 'drizzle-orm';
import type {
  AnnouncementAudiencePreview,
  AnnouncementAudienceType,
  AnnouncementItem,
  AnnouncementPriority,
  NotificationPreferences,
  PushSubscriptionStatus,
} from '../../../shared/types/domain.ts';
import type {OutboxBatchResult} from '../../adapters/DataAdapter.ts';
import {
  BusinessRuleError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors/AppError.ts';
import {withRlsTransaction} from '../index.ts';
import {
  announcementReadReceipts,
  announcements,
  clubs,
  events,
  notificationOutbox,
  notificationPreferences,
  notifications,
  pushSubscriptions,
  registrations,
  users,
} from '../schema.ts';
import {
  isUuid,
  mapAnnouncementRow,
  mapNotificationPreferencesRow,
} from './mappers.ts';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const ELIGIBLE_REGISTRATION_STATUSES = ['confirmed', 'attended'] as const;

export class AnnouncementsRepository {
  async previewAnnouncementAudience(input: {
    audienceType: AnnouncementAudienceType;
    clubId?: string | null;
    eventId?: string | null;
  }): Promise<AnnouncementAudiencePreview> {
    return withRlsTransaction('announcements.previewAudience', async (tx) => {
      if (input.audienceType === 'all_students') {
        const [{count}] = await tx
          .select({count: sql<number>`count(*)::int`})
          .from(users)
          .where(eq(users.accountStatus, 'active'));

        return {
          audienceType: 'all_students',
          clubId: input.clubId ?? null,
          eventId: null,
          eventTitle: null,
          eligibleCount: count ?? 0,
          confirmationText: `This announcement will be visible to ${count ?? 0} active students across CampusVerse.`,
        };
      }

      if (!isUuid(input.eventId)) {
        throw new NotFoundError('Target event not found');
      }

      const [eventRow] = await tx
        .select({
          id: events.id,
          title: events.title,
          clubId: events.clubId,
          status: events.status,
        })
        .from(events)
        .where(eq(events.id, input.eventId))
        .limit(1);

      if (!eventRow) {
        throw new NotFoundError('Target event not found');
      }

      const [{count}] = await tx
        .select({count: sql<number>`count(*)::int`})
        .from(registrations)
        .where(
          and(
            eq(registrations.eventId, eventRow.id),
            inArray(registrations.status, [...ELIGIBLE_REGISTRATION_STATUSES]),
          ),
        );

      return {
        audienceType: 'event_registrants',
        clubId: eventRow.clubId,
        eventId: eventRow.id,
        eventTitle: eventRow.title,
        eligibleCount: count ?? 0,
        confirmationText: `This announcement will be visible to ${count ?? 0} confirmed student registrants of ${eventRow.title}.`,
      };
    });
  }

  async createAnnouncement(input: {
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
  }): Promise<AnnouncementItem> {
    return withRlsTransaction('announcements.create', async (tx) => {
      let resolvedClubId: string | null = isUuid(input.clubId) ? input.clubId : null;
      let resolvedClubName: string | null = null;
      let resolvedEventId: string | null = null;
      let resolvedEventTitle: string | null = null;

      if (input.audienceType === 'event_registrants') {
        if (!isUuid(input.eventId)) {
          throw new NotFoundError('Target event is required for event-registrant announcements');
        }
        const [ev] = await tx
          .select({
            id: events.id,
            title: events.title,
            clubId: events.clubId,
            status: events.status,
          })
          .from(events)
          .where(eq(events.id, input.eventId))
          .limit(1);

        if (!ev) throw new NotFoundError('Target event not found');
        if (ev.status === 'cancelled') {
          throw new BusinessRuleError(
            'EVENT_CANCELLED',
            'Cannot publish event-registrant announcements for a cancelled event',
          );
        }

        resolvedEventId = ev.id;
        resolvedEventTitle = ev.title;
        resolvedClubId = ev.clubId;
      }

      if (resolvedClubId) {
        const [clubRow] = await tx
          .select({name: clubs.name})
          .from(clubs)
          .where(eq(clubs.id, resolvedClubId))
          .limit(1);
        resolvedClubName = clubRow?.name ?? null;
      }

      const now = new Date();
      const publishedAt = input.publishNow ? now : null;
      const expiresAtExpr = publishedAt
        ? sql`${publishedAt.toISOString()}::timestamptz + interval '24 hours'`
        : null;

      const [inserted] = await tx
        .insert(announcements)
        .values({
          publisherId: input.publisherId,
          publisherName: input.publisherName,
          publisherRole: input.publisherRole,
          audienceType: input.audienceType,
          clubId: resolvedClubId,
          eventId: resolvedEventId,
          title: input.title,
          bodySanitized: input.bodySanitized,
          priority: input.priority,
          isPinned: input.isPinned,
          status: input.publishNow ? 'published' : 'draft',
          publishedAt,
          expiresAt: expiresAtExpr as unknown as Date | null,
          version: 1,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      if (input.publishNow) {
        await tx.insert(notificationOutbox).values({
          kind: 'announcement_published',
          entityId: inserted.id,
          audienceType: inserted.audienceType,
          eventId: inserted.eventId,
          status: 'pending',
          nextRetryAt: now,
        });
      }

      return mapAnnouncementRow(inserted, {
        clubName: resolvedClubName,
        eventTitle: resolvedEventTitle,
      });
    });
  }

  async updateAnnouncement(
    announcementId: string,
    updates: {
      title?: string;
      bodySanitized?: string;
      priority?: AnnouncementPriority;
      isPinned?: boolean;
      notifyStudents?: boolean;
    },
  ): Promise<AnnouncementItem | null> {
    if (!isUuid(announcementId)) return null;

    return withRlsTransaction('announcements.update', async (tx) => {
      const [existing] = await tx
        .select()
        .from(announcements)
        .where(eq(announcements.id, announcementId))
        .for('update')
        .limit(1);

      if (!existing) return null;
      if (existing.status === 'deleted') {
        throw new BusinessRuleError('ANNOUNCEMENT_DELETED', 'Deleted announcements cannot be edited');
      }
      if (
        existing.status === 'expired' ||
        (existing.expiresAt && existing.expiresAt.getTime() <= Date.now())
      ) {
        throw new BusinessRuleError(
          'ANNOUNCEMENT_EXPIRED',
          'Expired announcements cannot be extended or edited; publish a new announcement instead',
        );
      }

      const now = new Date();
      const [updated] = await tx
        .update(announcements)
        .set({
          title: updates.title ?? existing.title,
          bodySanitized: updates.bodySanitized ?? existing.bodySanitized,
          priority: updates.priority ?? existing.priority,
          isPinned: updates.isPinned ?? existing.isPinned,
          version: existing.version + 1,
          updatedAt: now,
        })
        .where(eq(announcements.id, announcementId))
        .returning();

      if (updated.status === 'published' && updates.notifyStudents) {
        await tx.insert(notificationOutbox).values({
          kind: 'announcement_updated',
          entityId: updated.id,
          audienceType: updated.audienceType,
          eventId: updated.eventId,
          status: 'pending',
          nextRetryAt: now,
        });
      }

      return mapAnnouncementRow(updated);
    });
  }

  async publishAnnouncement(announcementId: string): Promise<AnnouncementItem | null> {
    if (!isUuid(announcementId)) return null;

    return withRlsTransaction('announcements.publish', async (tx) => {
      const [existing] = await tx
        .select()
        .from(announcements)
        .where(eq(announcements.id, announcementId))
        .for('update')
        .limit(1);

      if (!existing) return null;
      if (existing.status === 'deleted') {
        throw new BusinessRuleError('ANNOUNCEMENT_DELETED', 'Deleted announcements cannot be published');
      }
      if (
        existing.status === 'published' &&
        existing.expiresAt &&
        existing.expiresAt.getTime() > Date.now()
      ) {
        return mapAnnouncementRow(existing);
      }

      const now = new Date();
      const expiresAtExpr = sql`${now.toISOString()}::timestamptz + interval '24 hours'`;

      const [updated] = await tx
        .update(announcements)
        .set({
          status: 'published',
          publishedAt: now,
          expiresAt: expiresAtExpr as unknown as Date | null,
          updatedAt: now,
        })
        .where(eq(announcements.id, announcementId))
        .returning();

      await tx.insert(notificationOutbox).values({
        kind: 'announcement_published',
        entityId: updated.id,
        audienceType: updated.audienceType,
        eventId: updated.eventId,
        status: 'pending',
        nextRetryAt: now,
      });

      return mapAnnouncementRow(updated);
    });
  }

  async unpublishAnnouncement(announcementId: string): Promise<AnnouncementItem | null> {
    if (!isUuid(announcementId)) return null;
    return withRlsTransaction('announcements.unpublish', async (tx) => {
      const now = new Date();
      const [updated] = await tx
        .update(announcements)
        .set({status: 'unpublished', updatedAt: now})
        .where(eq(announcements.id, announcementId))
        .returning();
      if (!updated) return null;

      await tx
        .update(notificationOutbox)
        .set({status: 'cancelled', completedAt: now})
        .where(
          and(
            eq(notificationOutbox.entityId, announcementId),
            inArray(notificationOutbox.status, ['pending', 'processing']),
          ),
        );

      return mapAnnouncementRow(updated);
    });
  }

  async archiveAnnouncement(announcementId: string): Promise<AnnouncementItem | null> {
    if (!isUuid(announcementId)) return null;
    return withRlsTransaction('announcements.archive', async (tx) => {
      const now = new Date();
      const [updated] = await tx
        .update(announcements)
        .set({status: 'archived', updatedAt: now})
        .where(eq(announcements.id, announcementId))
        .returning();
      if (!updated) return null;

      await tx
        .update(notificationOutbox)
        .set({status: 'cancelled', completedAt: now})
        .where(
          and(
            eq(notificationOutbox.entityId, announcementId),
            inArray(notificationOutbox.status, ['pending', 'processing']),
          ),
        );

      return mapAnnouncementRow(updated);
    });
  }

  async deleteAnnouncement(
    announcementId: string,
    actorUserId: string,
    reason = 'Removed by authorized publisher',
  ): Promise<AnnouncementItem | null> {
    if (!isUuid(announcementId)) return null;
    return withRlsTransaction('announcements.delete', async (tx) => {
      const [existing] = await tx
        .select()
        .from(announcements)
        .where(eq(announcements.id, announcementId))
        .for('update')
        .limit(1);

      if (!existing) return null;
      if (existing.status === 'deleted') {
        return mapAnnouncementRow(existing);
      }

      const now = new Date();
      const [deleted] = await tx
        .update(announcements)
        .set({
          status: 'deleted',
          deletedAt: now,
          deletedBy: isUuid(actorUserId) ? actorUserId : null,
          deleteReason: reason.trim(),
          updatedAt: now,
        })
        .where(eq(announcements.id, announcementId))
        .returning();

      await tx
        .update(notificationOutbox)
        .set({status: 'cancelled', completedAt: now})
        .where(
          and(
            eq(notificationOutbox.entityId, announcementId),
            inArray(notificationOutbox.status, ['pending', 'processing']),
          ),
        );

      await tx
        .delete(notifications)
        .where(eq(notifications.link, `/app/student/announcements?id=${announcementId}`));

      return mapAnnouncementRow(deleted);
    });
  }

  async getAnnouncementByIdRaw(announcementId: string): Promise<AnnouncementItem | null> {
    if (!isUuid(announcementId)) return null;
    return withRlsTransaction('announcements.getRaw', async (tx) => {
      const rows = await tx
        .select({
          ann: announcements,
          clubName: clubs.name,
          eventTitle: events.title,
        })
        .from(announcements)
        .leftJoin(clubs, eq(announcements.clubId, clubs.id))
        .leftJoin(events, eq(announcements.eventId, events.id))
        .where(eq(announcements.id, announcementId))
        .limit(1);

      if (!rows[0]) return null;
      return mapAnnouncementRow(rows[0].ann, {
        clubName: rows[0].clubName,
        eventTitle: rows[0].eventTitle,
      });
    });
  }

  async listPublisherAnnouncements(filters?: {
    clubId?: string;
    eventId?: string;
    includeDeleted?: boolean;
  }): Promise<AnnouncementItem[]> {
    return withRlsTransaction('announcements.listPublisher', async (tx) => {
      const conditions = [];
      if (filters?.clubId && isUuid(filters.clubId)) {
        conditions.push(eq(announcements.clubId, filters.clubId));
      }
      if (filters?.eventId && isUuid(filters.eventId)) {
        conditions.push(eq(announcements.eventId, filters.eventId));
      }
      if (!filters?.includeDeleted) {
        conditions.push(sql`${announcements.status} <> 'deleted'`);
      }

      const rows = await tx
        .select({
          ann: announcements,
          clubName: clubs.name,
          eventTitle: events.title,
        })
        .from(announcements)
        .leftJoin(clubs, eq(announcements.clubId, clubs.id))
        .leftJoin(events, eq(announcements.eventId, events.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(announcements.createdAt))
        .limit(100);

      return rows.map((r) =>
        mapAnnouncementRow(r.ann, {
          clubName: r.clubName,
          eventTitle: r.eventTitle,
        }),
      );
    });
  }

  async listStudentAnnouncementsFeed(
    userId: string,
    filters?: {
      filter?: 'all' | 'unread' | 'all_students' | 'event_registrants';
      eventId?: string;
      cursor?: string;
      limit?: number;
    },
  ): Promise<{items: AnnouncementItem[]; nextCursor: string | null; unreadCount: number}> {
    if (!isUuid(userId)) {
      return {items: [], nextCursor: null, unreadCount: 0};
    }

    const pageSize = Math.min(50, Math.max(1, filters?.limit ?? 20));

    return withRlsTransaction('announcements.studentFeed', async (tx) => {
      const [userRow] = await tx
        .select({accountStatus: users.accountStatus})
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      if (!userRow || userRow.accountStatus !== 'active') {
        return {items: [], nextCursor: null, unreadCount: 0};
      }

      const now = new Date();
      const eligibilityCondition = or(
        eq(announcements.audienceType, 'all_students'),
        and(
          eq(announcements.audienceType, 'event_registrants'),
          isNotNull(registrations.id),
        ),
      );

      const baseConditions = [
        eq(announcements.status, 'published'),
        gt(announcements.expiresAt, now),
        eligibilityCondition,
      ];

      if (filters?.filter === 'all_students') {
        baseConditions.push(eq(announcements.audienceType, 'all_students'));
      } else if (filters?.filter === 'event_registrants') {
        baseConditions.push(eq(announcements.audienceType, 'event_registrants'));
      }

      if (filters?.filter === 'unread') {
        baseConditions.push(isNull(announcementReadReceipts.id));
      }

      if (filters?.eventId && isUuid(filters.eventId)) {
        baseConditions.push(eq(announcements.eventId, filters.eventId));
      }

      if (filters?.cursor) {
        const cursorDate = new Date(filters.cursor);
        if (!Number.isNaN(cursorDate.getTime())) {
          baseConditions.push(lte(announcements.publishedAt, cursorDate));
        }
      }

      const [rows, unreadRows] = await Promise.all([
        tx
          .select({
            ann: announcements,
            clubName: clubs.name,
            eventTitle: events.title,
            readAt: announcementReadReceipts.readAt,
          })
          .from(announcements)
          .leftJoin(clubs, eq(announcements.clubId, clubs.id))
          .leftJoin(events, eq(announcements.eventId, events.id))
          .leftJoin(
            registrations,
            and(
              eq(registrations.eventId, announcements.eventId),
              eq(registrations.userId, userId),
              inArray(registrations.status, [...ELIGIBLE_REGISTRATION_STATUSES]),
            ),
          )
          .leftJoin(
            announcementReadReceipts,
            and(
              eq(announcementReadReceipts.announcementId, announcements.id),
              eq(announcementReadReceipts.userId, userId),
            ),
          )
          .where(and(...baseConditions))
          .orderBy(desc(announcements.isPinned), desc(announcements.publishedAt))
          .limit(pageSize + 1),

        tx
          .select({count: sql<number>`count(*)::int`})
          .from(announcements)
          .leftJoin(
            registrations,
            and(
              eq(registrations.eventId, announcements.eventId),
              eq(registrations.userId, userId),
              inArray(registrations.status, [...ELIGIBLE_REGISTRATION_STATUSES]),
            ),
          )
          .leftJoin(
            announcementReadReceipts,
            and(
              eq(announcementReadReceipts.announcementId, announcements.id),
              eq(announcementReadReceipts.userId, userId),
            ),
          )
          .where(
            and(
              eq(announcements.status, 'published'),
              gt(announcements.expiresAt, now),
              eligibilityCondition,
              isNull(announcementReadReceipts.id),
            ),
          ),
      ]);

      const hasMore = rows.length > pageSize;
      const slice = hasMore ? rows.slice(0, pageSize) : rows;
      const nextCursor =
        hasMore && slice[slice.length - 1]?.ann.publishedAt
          ? slice[slice.length - 1].ann.publishedAt!.toISOString()
          : null;

      return {
        items: slice.map((r) =>
          mapAnnouncementRow(r.ann, {
            clubName: r.clubName,
            eventTitle: r.eventTitle,
            isRead: Boolean(r.readAt),
            readAt: r.readAt ? r.readAt.toISOString() : null,
            includeFullBody: false,
          }),
        ),
        nextCursor,
        unreadCount: unreadRows[0]?.count ?? 0,
      };
    });
  }

  async getStudentAnnouncementDetail(
    userId: string,
    announcementId: string,
  ): Promise<AnnouncementItem | null> {
    if (!isUuid(userId) || !isUuid(announcementId)) return null;

    return withRlsTransaction('announcements.studentDetail', async (tx) => {
      const [userRow] = await tx
        .select({accountStatus: users.accountStatus})
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      if (!userRow || userRow.accountStatus !== 'active') {
        throw new ForbiddenError('Active student account required to view announcements');
      }

      const now = new Date();
      const rows = await tx
        .select({
          ann: announcements,
          clubName: clubs.name,
          eventTitle: events.title,
          regId: registrations.id,
          readAt: announcementReadReceipts.readAt,
        })
        .from(announcements)
        .leftJoin(clubs, eq(announcements.clubId, clubs.id))
        .leftJoin(events, eq(announcements.eventId, events.id))
        .leftJoin(
          registrations,
          and(
            eq(registrations.eventId, announcements.eventId),
            eq(registrations.userId, userId),
            inArray(registrations.status, [...ELIGIBLE_REGISTRATION_STATUSES]),
          ),
        )
        .leftJoin(
          announcementReadReceipts,
          and(
            eq(announcementReadReceipts.announcementId, announcements.id),
            eq(announcementReadReceipts.userId, userId),
          ),
        )
        .where(eq(announcements.id, announcementId))
        .limit(1);

      const found = rows[0];
      if (!found) return null;

      const {ann, regId} = found;
      if (
        ann.status !== 'published' ||
        !ann.expiresAt ||
        ann.expiresAt.getTime() <= now.getTime()
      ) {
        throw new NotFoundError('This announcement is no longer available.');
      }

      if (ann.audienceType === 'event_registrants' && !regId) {
        throw new ForbiddenError('You are not eligible to view this event-specific announcement');
      }

      return mapAnnouncementRow(ann, {
        clubName: found.clubName,
        eventTitle: found.eventTitle,
        isRead: Boolean(found.readAt),
        readAt: found.readAt ? found.readAt.toISOString() : null,
        includeFullBody: true,
      });
    });
  }

  async markAnnouncementRead(userId: string, announcementId: string): Promise<void> {
    if (!isUuid(userId) || !isUuid(announcementId)) return;
    await withRlsTransaction('announcements.markRead', async (tx) => {
      await tx
        .insert(announcementReadReceipts)
        .values({announcementId, userId})
        .onConflictDoNothing({
          target: [announcementReadReceipts.announcementId, announcementReadReceipts.userId],
        });
    });
  }

  async cleanupExpiredAnnouncements(batchSize = 200): Promise<number> {
    return withRlsTransaction('announcements.cleanupExpired', async (tx) => {
      const now = new Date();
      const overdue = await tx
        .select({id: announcements.id})
        .from(announcements)
        .where(
          and(
            eq(announcements.status, 'published'),
            lte(announcements.expiresAt, now),
          ),
        )
        .limit(batchSize)
        .for('update', {skipLocked: true});

      if (overdue.length === 0) return 0;
      const ids = overdue.map((r) => r.id);

      await tx
        .update(announcements)
        .set({status: 'expired', updatedAt: now})
        .where(inArray(announcements.id, ids));

      await tx
        .update(notificationOutbox)
        .set({status: 'cancelled', completedAt: now})
        .where(
          and(
            inArray(notificationOutbox.entityId, ids),
            inArray(notificationOutbox.status, ['pending', 'processing']),
          ),
        );

      return ids.length;
    });
  }

  async processNextOutboxBatch(batchSize = 500): Promise<OutboxBatchResult> {
    return withRlsTransaction('outbox.processBatch', async (tx) => {
      const now = new Date();
      const jobs = await tx
        .select()
        .from(notificationOutbox)
        .where(
          and(
            inArray(notificationOutbox.status, ['pending', 'processing']),
            lte(notificationOutbox.nextRetryAt, now),
          ),
        )
        .orderBy(notificationOutbox.nextRetryAt)
        .limit(1)
        .for('update', {skipLocked: true});

      const job = jobs[0];
      if (!job) {
        return {jobId: null, processedInBatch: 0, hasMore: false, pushTargets: []};
      }

      const [ann] = await tx
        .select()
        .from(announcements)
        .where(eq(announcements.id, job.entityId))
        .limit(1);

      if (
        !ann ||
        ann.status !== 'published' ||
        !ann.expiresAt ||
        ann.expiresAt.getTime() <= now.getTime()
      ) {
        await tx
          .update(notificationOutbox)
          .set({status: 'cancelled', completedAt: now})
          .where(eq(notificationOutbox.id, job.id));
        return {jobId: job.id, processedInBatch: 0, hasMore: false, pushTargets: []};
      }

      let recipientBatch: Array<{
        userId: string;
        inAppAnnouncements: boolean | null;
        pushAnnouncements: boolean | null;
      }> = [];

      if (ann.audienceType === 'all_students') {
        recipientBatch = await tx
          .select({
            userId: users.id,
            inAppAnnouncements: notificationPreferences.inAppAnnouncements,
            pushAnnouncements: notificationPreferences.pushAnnouncements,
          })
          .from(users)
          .leftJoin(notificationPreferences, eq(notificationPreferences.userId, users.id))
          .where(
            and(
              eq(users.accountStatus, 'active'),
              job.cursorUserId ? gt(users.id, job.cursorUserId) : sql`true`,
            ),
          )
          .orderBy(users.id)
          .limit(batchSize);
      } else if (ann.eventId) {
        recipientBatch = await tx
          .select({
            userId: users.id,
            inAppAnnouncements: notificationPreferences.inAppAnnouncements,
            pushAnnouncements: notificationPreferences.pushAnnouncements,
          })
          .from(registrations)
          .innerJoin(users, eq(users.id, registrations.userId))
          .leftJoin(notificationPreferences, eq(notificationPreferences.userId, users.id))
          .where(
            and(
              eq(registrations.eventId, ann.eventId),
              inArray(registrations.status, [...ELIGIBLE_REGISTRATION_STATUSES]),
              eq(users.accountStatus, 'active'),
              job.cursorUserId ? gt(users.id, job.cursorUserId) : sql`true`,
            ),
          )
          .orderBy(users.id)
          .limit(batchSize);
      }

      if (recipientBatch.length === 0) {
        await tx
          .update(notificationOutbox)
          .set({status: 'completed', completedAt: now})
          .where(eq(notificationOutbox.id, job.id));
        return {jobId: job.id, processedInBatch: 0, hasMore: false, pushTargets: []};
      }

      const inAppUserIds = recipientBatch
        .filter((r) => r.inAppAnnouncements !== false)
        .map((r) => r.userId);

      if (inAppUserIds.length > 0) {
        const link = `/app/student/announcements?id=${ann.id}`;
        await tx
          .insert(notifications)
          .values(
            inAppUserIds.map((uid) => ({
              userId: uid,
              type: 'announcement',
              title: ann.title,
              message:
                ann.audienceType === 'all_students'
                  ? 'New CampusVerse announcement: Important campus update.'
                  : "New announcement for an event you're registered for.",
              link,
              dedupeKey: `ann:${ann.id}:v${ann.version}:${uid}`,
            })),
          )
          .onConflictDoNothing({
            target: [notifications.userId, notifications.dedupeKey],
          });
      }

      const pushUserIds = recipientBatch
        .filter((r) => r.pushAnnouncements !== false)
        .map((r) => r.userId);

      const subs =
        pushUserIds.length > 0
          ? await tx
              .select()
              .from(pushSubscriptions)
              .where(
                and(
                  inArray(pushSubscriptions.userId, pushUserIds),
                  eq(pushSubscriptions.isActive, true),
                ),
              )
          : [];

      const nextCursor = recipientBatch[recipientBatch.length - 1].userId;
      const hasMore = recipientBatch.length === batchSize;

      await tx
        .update(notificationOutbox)
        .set({
          status: hasMore ? 'processing' : 'completed',
          cursorUserId: nextCursor,
          processedCount: job.processedCount + recipientBatch.length,
          completedAt: hasMore ? null : now,
        })
        .where(eq(notificationOutbox.id, job.id));

      const pushBody =
        ann.audienceType === 'all_students'
          ? 'New CampusVerse announcement: Important campus update.'
          : "New announcement for an event you're registered for.";

      return {
        jobId: job.id,
        processedInBatch: recipientBatch.length,
        hasMore,
        pushTargets: subs.map((s) => ({
          subscriptionId: s.id,
          userId: s.userId,
          endpoint: s.endpoint,
          p256dh: s.p256dh,
          auth: s.auth,
          title: 'CampusVerse',
          body: pushBody,
          link: `/app/student/announcements?id=${ann.id}`,
        })),
      };
    });
  }

  // --- Notification Preferences & PWA Push Subscriptions ---

  async getNotificationPreferences(userId: string): Promise<NotificationPreferences> {
    return withRlsTransaction('notifications.getPrefs', async (tx) => {
      const [existing] = await tx
        .select()
        .from(notificationPreferences)
        .where(eq(notificationPreferences.userId, userId))
        .limit(1);

      if (existing) {
        return mapNotificationPreferencesRow(existing);
      }

      const [inserted] = await tx
        .insert(notificationPreferences)
        .values({userId})
        .onConflictDoNothing()
        .returning();

      if (inserted) return mapNotificationPreferencesRow(inserted);

      const [fallback] = await tx
        .select()
        .from(notificationPreferences)
        .where(eq(notificationPreferences.userId, userId))
        .limit(1);

      return mapNotificationPreferencesRow(fallback);
    });
  }

  async updateNotificationPreferences(
    userId: string,
    updates: Partial<
      Pick<
        NotificationPreferences,
        'inAppAnnouncements' | 'inAppInvitations' | 'pushAnnouncements' | 'pushInvitations'
      >
    >,
  ): Promise<NotificationPreferences> {
    return withRlsTransaction('notifications.updatePrefs', async (tx) => {
      const now = new Date();
      const [saved] = await tx
        .insert(notificationPreferences)
        .values({
          userId,
          inAppAnnouncements: updates.inAppAnnouncements ?? true,
          inAppInvitations: updates.inAppInvitations ?? true,
          pushAnnouncements: updates.pushAnnouncements ?? true,
          pushInvitations: updates.pushInvitations ?? true,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [notificationPreferences.userId],
          set: {
            ...(updates.inAppAnnouncements !== undefined
              ? {inAppAnnouncements: updates.inAppAnnouncements}
              : {}),
            ...(updates.inAppInvitations !== undefined
              ? {inAppInvitations: updates.inAppInvitations}
              : {}),
            ...(updates.pushAnnouncements !== undefined
              ? {pushAnnouncements: updates.pushAnnouncements}
              : {}),
            ...(updates.pushInvitations !== undefined
              ? {pushInvitations: updates.pushInvitations}
              : {}),
            updatedAt: now,
          },
        })
        .returning();

      return mapNotificationPreferencesRow(saved);
    });
  }

  async upsertPushSubscription(input: {
    userId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent?: string;
  }): Promise<void> {
    await withRlsTransaction('push.subscribe', async (tx) => {
      await tx
        .insert(pushSubscriptions)
        .values({
          userId: input.userId,
          endpoint: input.endpoint,
          p256dh: input.p256dh,
          auth: input.auth,
          userAgent: input.userAgent?.slice(0, 240) || '',
          isActive: true,
          revokedAt: null,
        })
        .onConflictDoUpdate({
          target: [pushSubscriptions.endpoint],
          set: {
            userId: input.userId,
            p256dh: input.p256dh,
            auth: input.auth,
            userAgent: input.userAgent?.slice(0, 240) || '',
            isActive: true,
            revokedAt: null,
          },
        });
    });
  }

  async removePushSubscription(userId: string, endpoint?: string): Promise<void> {
    await withRlsTransaction('push.unsubscribe', async (tx) => {
      const now = new Date();
      await tx
        .update(pushSubscriptions)
        .set({isActive: false, revokedAt: now})
        .where(
          endpoint
            ? and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint))
            : eq(pushSubscriptions.userId, userId),
        );
    });
  }

  async getPushSubscriptionStatus(
    userId: string,
    vapidPublicKey: string | null,
  ): Promise<PushSubscriptionStatus> {
    return withRlsTransaction('push.status', async (tx) => {
      const devices = await tx
        .select({
          id: pushSubscriptions.id,
          userAgent: pushSubscriptions.userAgent,
          createdAt: pushSubscriptions.createdAt,
          lastDeliveredAt: pushSubscriptions.lastDeliveredAt,
        })
        .from(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.userId, userId),
            eq(pushSubscriptions.isActive, true),
          ),
        )
        .orderBy(desc(pushSubscriptions.createdAt));

      return {
        supported: Boolean(vapidPublicKey),
        vapidPublicKey,
        activeDevicesCount: devices.length,
        devices: devices.map((d) => ({
          id: d.id,
          userAgent: d.userAgent || 'Browser Device',
          createdAt: d.createdAt.toISOString(),
          lastDeliveredAt: d.lastDeliveredAt ? d.lastDeliveredAt.toISOString() : null,
        })),
      };
    });
  }

  async deactivatePushSubscriptionById(subscriptionId: string): Promise<void> {
    if (!isUuid(subscriptionId)) return;
    await withRlsTransaction('push.deactivate', async (tx) => {
      await tx
        .update(pushSubscriptions)
        .set({isActive: false, revokedAt: new Date()})
        .where(eq(pushSubscriptions.id, subscriptionId));
    });
  }
}

void TWENTY_FOUR_HOURS_MS;