import {Router, type NextFunction, type Request, type Response} from 'express';
import {CLUB_ROLE_LABELS} from '../../../shared/constants/permissions.ts';
import {
  createAnnouncementSchema,
  deleteAnnouncementSchema,
  pushSubscribeSchema,
  updateAnnouncementSchema,
  updateNotificationPreferencesSchema,
} from '../../../shared/schemas/validation.ts';
import type {
  AnnouncementAudiencePreview,
  AnnouncementAudienceType,
  AnnouncementItem,
  AnnouncementPriority,
  ClubMembership,
  NotificationPreferences,
  PushSubscriptionStatus,
} from '../../../shared/types/domain.ts';
import type {DataAdapter} from '../../adapters/DataAdapter.ts';
import {env} from '../../config/env.ts';
import {requireAuth, requireSuperAdmin} from '../../middleware/authorization.ts';
import {validateBody} from '../../middleware/validation.ts';
import {
  BusinessRuleError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors/AppError.ts';
import {sendSuccess} from '../../shared/responses/apiResponse.ts';
import {triggerOutboxDrain} from '../../workers/notificationOutboxWorker.ts';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AnnouncementActor {
  id: string;
  name: string;
  isSuperAdmin: boolean;
  memberships: ClubMembership[];
}

export class AnnouncementsService {
  constructor(private readonly adapter: DataAdapter) {}

  private normalizeRole(role: unknown): string {
    return String(role ?? '')
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
  }

  private isValidLeaderRole(role: unknown): boolean {
    const normalized = this.normalizeRole(role);
    return (
      normalized === 'president' ||
      normalized === 'vice_president' ||
      normalized === 'club_president' ||
      normalized === 'club_vice_president' ||
      normalized === 'vp'
    );
  }

  private getValidLeaderMembership(
    actor: AnnouncementActor,
    clubId?: string | null,
  ): ClubMembership | undefined {
    const activeLeaders = (actor.memberships ?? []).filter((m) => {
      const status = String((m as ClubMembership & {status?: string}).status ?? 'active').toLowerCase();
      const isActive = !status || status === 'active' || status === 'approved';
      return isActive && this.isValidLeaderRole(m.role);
    });

    if (clubId) {
      const exactMatch = activeLeaders.find((m) => m.clubId === clubId);
      if (exactMatch) return exactMatch;
    }
    return activeLeaders[0];
  }

  private safeDrainOutbox(): void {
    try {
      const maybePromise = triggerOutboxDrain(this.adapter) as unknown;
      if (
        maybePromise &&
        typeof (maybePromise as {catch?: (fn: () => void) => unknown}).catch === 'function'
      ) {
        (maybePromise as {catch: (fn: () => void) => unknown}).catch(() => undefined);
      }
    } catch {
      // Background outbox worker handles retries and backoff
    }
  }

  private async resolvePublisher(actor: AnnouncementActor): Promise<{
    publisherId: string;
    publisherName: string;
  }> {
    if (UUID_REGEX.test(actor.id)) {
      return {
        publisherId: actor.id,
        publisherName: actor.name.trim() || 'CampusVerse Publisher',
      };
    }

    const dbUser = await this.adapter.getUserById(actor.id);
    if (dbUser && UUID_REGEX.test(dbUser.id)) {
      return {
        publisherId: dbUser.id,
        publisherName: dbUser.name.trim() || actor.name.trim() || 'CampusVerse Publisher',
      };
    }

    throw new BusinessRuleError(
      'INVALID_PUBLISHER_ID',
      'Unable to resolve a valid UUID user record for the announcement publisher.',
    );
  }

  private async assertCanPublish(
    actor: AnnouncementActor,
    input: {
      audienceType: AnnouncementAudienceType;
      clubId?: string | null;
      eventId?: string | null;
    },
  ): Promise<{publisherRole: string; clubId: string | null; eventId: string | null}> {
    if (actor.isSuperAdmin) {
      if (input.audienceType === 'event_registrants') {
        if (!input.eventId) {
          throw new BusinessRuleError(
            'EVENT_REQUIRED',
            'An eventId is required when targeting event registrants.',
          );
        }
        const ev = await this.adapter.getEventById(input.eventId);
        if (!ev) {
          throw new NotFoundError('Target event not found.');
        }
        return {
          publisherRole: 'Super Admin',
          clubId: ev.clubId,
          eventId: ev.id,
        };
      }

      return {
        publisherRole: 'Super Admin',
        clubId: input.clubId ?? null,
        eventId: null,
      };
    }

    // Only valid Club Presidents or Vice Presidents (or Super Admin) may publish
    if (input.audienceType === 'all_students') {
      const leaderMembership = this.getValidLeaderMembership(actor, input.clubId);
      if (!leaderMembership) {
        throw new ForbiddenError(
          'Only Super Admins, Club Presidents, or Vice Presidents can publish campus-wide announcements.',
        );
      }
      const roleLabel =
        CLUB_ROLE_LABELS[leaderMembership.role] ||
        (this.normalizeRole(leaderMembership.role).includes('vice') ||
        this.normalizeRole(leaderMembership.role) === 'vp'
          ? 'Vice President'
          : 'President');
      return {
        publisherRole: `${roleLabel} · ${leaderMembership.clubName || 'Club'}`,
        clubId: leaderMembership.clubId,
        eventId: null,
      };
    }

    if (!input.eventId) {
      throw new BusinessRuleError(
        'EVENT_REQUIRED',
        'An eventId is required when targeting event registrants.',
      );
    }

    const ev = await this.adapter.getEventById(input.eventId);
    if (!ev) {
      throw new NotFoundError('Target event not found.');
    }
    if (ev.status === 'cancelled') {
      throw new BusinessRuleError(
        'EVENT_CANCELLED',
        'Cannot publish event-registrant announcements for a cancelled event.',
      );
    }

    const leaderMembership = this.getValidLeaderMembership(actor, ev.clubId);
    if (!leaderMembership) {
      throw new ForbiddenError(
        'Only a valid President or Vice President of this club (or Super Admin) can publish announcements.',
      );
    }

    const roleLabel =
      CLUB_ROLE_LABELS[leaderMembership.role] ||
      (this.normalizeRole(leaderMembership.role).includes('vice') ||
      this.normalizeRole(leaderMembership.role) === 'vp'
        ? 'Vice President'
        : 'President');

    return {
      publisherRole: `${roleLabel} · ${ev.clubName}`,
      clubId: ev.clubId,
      eventId: ev.id,
    };
  }

  private async assertCanManageExisting(
    actor: AnnouncementActor,
    announcementId: string,
  ): Promise<AnnouncementItem> {
    const existing = await this.adapter.getAnnouncementByIdRaw(announcementId);
    if (!existing) {
      throw new NotFoundError('Announcement not found.');
    }

    // Super Admin can always manage or delete any announcement (including President/VP posts)
    if (actor.isSuperAdmin) {
      return existing;
    }

    if (existing.clubId) {
      const leaderMembership = this.getValidLeaderMembership(actor, existing.clubId);
      if (leaderMembership) {
        return existing;
      }
    }

    throw new ForbiddenError(
      'Only Super Admins, or the club’s President or Vice President, can manage or delete this announcement.',
    );
  }

  private safeAppendAuditLog(
    entry: Parameters<DataAdapter['appendAuditLog']>[0],
  ): Promise<void> {
    return Promise.resolve()
      .then(() => this.adapter.appendAuditLog(entry))
      .then(() => undefined)
      .catch(() => undefined);
  }

  async previewAudience(
    actor: AnnouncementActor,
    input: {
      audienceType: AnnouncementAudienceType;
      clubId?: string | null;
      eventId?: string | null;
    },
  ): Promise<AnnouncementAudiencePreview> {
    const scoped = await this.assertCanPublish(actor, input);
    return this.adapter.previewAnnouncementAudience({
      audienceType: input.audienceType,
      clubId: scoped.clubId,
      eventId: scoped.eventId,
    });
  }

  async create(
    actor: AnnouncementActor,
    input: {
      title: string;
      body: string;
      audienceType: AnnouncementAudienceType;
      clubId?: string | null;
      eventId?: string | null;
      priority: AnnouncementPriority;
      isPinned: boolean;
      publishNow: boolean;
    },
  ): Promise<AnnouncementItem> {
    const [{publisherRole, clubId, eventId}, publisher] = await Promise.all([
      this.assertCanPublish(actor, {
        audienceType: input.audienceType,
        clubId: input.clubId,
        eventId: input.eventId,
      }),
      this.resolvePublisher(actor),
    ]);

    const created = await this.adapter.createAnnouncement({
      publisherId: publisher.publisherId,
      publisherName: publisher.publisherName,
      publisherRole,
      audienceType: input.audienceType,
      clubId,
      eventId,
      title: input.title,
      bodySanitized: input.body,
      priority: input.priority,
      isPinned: input.isPinned,
      publishNow: input.publishNow,
    });

    await this.safeAppendAuditLog({
      actorId: publisher.publisherId,
      actorName: publisher.publisherName,
      actorContext: publisherRole,
      action: input.publishNow ? 'PUBLISHED_ANNOUNCEMENT' : 'CREATED_DRAFT_ANNOUNCEMENT',
      targetType: 'announcement',
      targetId: created.id,
      targetLabel: created.title,
      details: `Audience: ${created.audienceType}${created.eventId ? ` (event ${created.eventId})` : ''}; expiresAt: ${created.expiresAt || 'draft'}.`,
    });

    if (input.publishNow) {
      this.safeDrainOutbox();
    }

    return created;
  }

  async update(
    actor: AnnouncementActor,
    announcementId: string,
    updates: {
      title?: string;
      body?: string;
      priority?: AnnouncementPriority;
      isPinned?: boolean;
      notifyStudents?: boolean;
    },
  ): Promise<AnnouncementItem> {
    const existing = await this.assertCanManageExisting(actor, announcementId);
    const publisher = await this.resolvePublisher(actor);

    const updated = await this.adapter.updateAnnouncement(announcementId, {
      title: updates.title,
      bodySanitized: updates.body,
      priority: updates.priority,
      isPinned: updates.isPinned,
      notifyStudents: updates.notifyStudents,
    });
    if (!updated) {
      throw new NotFoundError('Announcement not found.');
    }

    await this.safeAppendAuditLog({
      actorId: publisher.publisherId,
      actorName: publisher.publisherName,
      actorContext: actor.isSuperAdmin ? 'Super Admin' : existing.publisherRole,
      action: 'UPDATED_ANNOUNCEMENT',
      targetType: 'announcement',
      targetId: announcementId,
      targetLabel: updated.title,
      details: `Updated announcement v${existing.version} -> v${updated.version} (notifyStudents=${Boolean(updates.notifyStudents)}).`,
    });

    if (updates.notifyStudents && updated.status === 'published') {
      this.safeDrainOutbox();
    }

    return updated;
  }

  async publish(actor: AnnouncementActor, announcementId: string): Promise<AnnouncementItem> {
    const existing = await this.assertCanManageExisting(actor, announcementId);
    await this.assertCanPublish(actor, {
      audienceType: existing.audienceType,
      clubId: existing.clubId,
      eventId: existing.eventId,
    });
    const publisher = await this.resolvePublisher(actor);

    const published = await this.adapter.publishAnnouncement(announcementId);
    if (!published) {
      throw new NotFoundError('Announcement not found.');
    }

    await this.safeAppendAuditLog({
      actorId: publisher.publisherId,
      actorName: publisher.publisherName,
      actorContext: actor.isSuperAdmin ? 'Super Admin' : existing.publisherRole,
      action: 'PUBLISHED_ANNOUNCEMENT',
      targetType: 'announcement',
      targetId: announcementId,
      targetLabel: published.title,
      details: `Published announcement with 24h expiry (${published.expiresAt}).`,
    });

    this.safeDrainOutbox();
    return published;
  }

  async unpublish(actor: AnnouncementActor, announcementId: string): Promise<AnnouncementItem> {
    const existing = await this.assertCanManageExisting(actor, announcementId);
    const publisher = await this.resolvePublisher(actor);

    const updated = await this.adapter.unpublishAnnouncement(announcementId);
    if (!updated) {
      throw new NotFoundError('Announcement not found.');
    }

    await this.safeAppendAuditLog({
      actorId: publisher.publisherId,
      actorName: publisher.publisherName,
      actorContext: actor.isSuperAdmin ? 'Super Admin' : existing.publisherRole,
      action: 'UNPUBLISHED_ANNOUNCEMENT',
      targetType: 'announcement',
      targetId: announcementId,
      targetLabel: updated.title,
      details: 'Unpublished announcement and cancelled pending delivery jobs.',
    });

    return updated;
  }

  async archive(actor: AnnouncementActor, announcementId: string): Promise<AnnouncementItem> {
    const existing = await this.assertCanManageExisting(actor, announcementId);
    const publisher = await this.resolvePublisher(actor);

    const updated = await this.adapter.archiveAnnouncement(announcementId);
    if (!updated) {
      throw new NotFoundError('Announcement not found.');
    }

    await this.safeAppendAuditLog({
      actorId: publisher.publisherId,
      actorName: publisher.publisherName,
      actorContext: actor.isSuperAdmin ? 'Super Admin' : existing.publisherRole,
      action: 'ARCHIVED_ANNOUNCEMENT',
      targetType: 'announcement',
      targetId: announcementId,
      targetLabel: updated.title,
      details: 'Archived announcement.',
    });

    return updated;
  }

  async delete(
    actor: AnnouncementActor,
    announcementId: string,
    reason?: string,
  ): Promise<AnnouncementItem> {
    const existing = await this.assertCanManageExisting(actor, announcementId);
    const publisher = await this.resolvePublisher(actor);

    const deleted = await this.adapter.deleteAnnouncement(
      announcementId,
      publisher.publisherId,
      reason,
    );
    if (!deleted) {
      throw new NotFoundError('Announcement not found.');
    }

    await this.safeAppendAuditLog({
      actorId: publisher.publisherId,
      actorName: publisher.publisherName,
      actorContext: actor.isSuperAdmin ? 'Super Admin' : existing.publisherRole,
      action: 'DELETED_ANNOUNCEMENT',
      targetType: 'announcement',
      targetId: announcementId,
      targetLabel: existing.title,
      details: `Deleted announcement (${existing.audienceType}). Reason: ${reason || 'Removed by authorized publisher'}.`,
    });

    return deleted;
  }

  async listManaged(
    actor: AnnouncementActor,
    filters?: {clubId?: string; eventId?: string},
  ): Promise<AnnouncementItem[]> {
    if (actor.isSuperAdmin) {
      return this.adapter.listPublisherAnnouncements({
        clubId: filters?.clubId,
        eventId: filters?.eventId,
      });
    }

    if (filters?.clubId) {
      const m = actor.memberships.find((mem) => mem.clubId === filters.clubId);
      if (!m) {
        throw new ForbiddenError('You do not belong to this club.');
      }
      return this.adapter.listPublisherAnnouncements({
        clubId: filters.clubId,
        eventId: filters.eventId,
      });
    }

    const clubIds = actor.memberships.map((m) => m.clubId);
    if (clubIds.length === 0) return [];

    const results = await Promise.all(
      clubIds.map((cid) => this.adapter.listPublisherAnnouncements({clubId: cid})),
    );
    const merged = results.flat();
    if (filters?.eventId) {
      return merged.filter((item) => item.eventId === filters.eventId);
    }
    return merged.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }

  // --- Student Feed & Read Receipts ---

  async listStudentFeed(
    userId: string,
    filters?: {
      filter?: 'all' | 'unread' | 'all_students' | 'event_registrants';
      eventId?: string;
      cursor?: string;
      limit?: number;
    },
  ) {
    return this.adapter.listStudentAnnouncementsFeed(userId, filters);
  }

  async getStudentDetail(userId: string, announcementId: string): Promise<AnnouncementItem> {
    const detail = await this.adapter.getStudentAnnouncementDetail(userId, announcementId);
    if (!detail) {
      throw new NotFoundError('This announcement is no longer available.');
    }
    return detail;
  }

  async markRead(userId: string, announcementId: string): Promise<void> {
    await this.getStudentDetail(userId, announcementId);
    await this.adapter.markAnnouncementRead(userId, announcementId);
  }

  // --- Notification Preferences & Web Push ---

  async getPreferences(userId: string): Promise<NotificationPreferences> {
    return this.adapter.getNotificationPreferences(userId);
  }

  async updatePreferences(
    actor: {id: string; name: string},
    updates: Partial<
      Pick<
        NotificationPreferences,
        'inAppAnnouncements' | 'inAppInvitations' | 'pushAnnouncements' | 'pushInvitations'
      >
    >,
  ): Promise<NotificationPreferences> {
    const prefs = await this.adapter.updateNotificationPreferences(actor.id, updates);
    await this.safeAppendAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorContext: 'Student',
      action: 'UPDATED_NOTIFICATION_PREFERENCES',
      targetType: 'notification_preferences',
      targetId: actor.id,
      targetLabel: actor.name,
      details: `Updated notification preferences: ${JSON.stringify(updates)}.`,
    });
    return prefs;
  }

  async subscribePush(
    actor: {id: string; name: string},
    input: {endpoint: string; p256dh: string; auth: string; userAgent?: string},
  ): Promise<void> {
    await this.adapter.upsertPushSubscription({
      userId: actor.id,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      userAgent: input.userAgent,
    });
    await this.safeAppendAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorContext: 'Student',
      action: 'SUBSCRIBED_WEB_PUSH',
      targetType: 'push_subscription',
      targetId: actor.id,
      targetLabel: actor.name,
      details: 'Registered PWA Web Push subscription.',
    });
  }

  async unsubscribePush(actor: {id: string; name: string}, endpoint?: string): Promise<void> {
    await this.adapter.removePushSubscription(actor.id, endpoint);
    await this.safeAppendAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorContext: 'Student',
      action: 'UNSUBSCRIBED_WEB_PUSH',
      targetType: 'push_subscription',
      targetId: actor.id,
      targetLabel: actor.name,
      details: 'Revoked PWA Web Push subscription.',
    });
  }

  async getPushStatus(userId: string): Promise<PushSubscriptionStatus> {
    const vapidPublicKey = process.env.VAPID_PUBLIC_KEY?.trim() || null;
    return this.adapter.getPushSubscriptionStatus(userId, vapidPublicKey);
  }
}

export function createAnnouncementsRoutes(adapter: DataAdapter): Router {
  const router = Router();
  const service = new AnnouncementsService(adapter);

  const getActor = (req: Request): AnnouncementActor => ({
    id: req.auth!.user.id,
    name: req.auth!.user.name,
    isSuperAdmin: req.auth!.user.isSuperAdmin,
    memberships: req.auth!.memberships,
  });

  // Student Feed & Detail
  router.get('/announcements', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const filterParam =
        typeof req.query.filter === 'string' &&
        ['all', 'unread', 'all_students', 'event_registrants'].includes(req.query.filter)
          ? (req.query.filter as 'all' | 'unread' | 'all_students' | 'event_registrants')
          : 'all';
      const eventId = typeof req.query.eventId === 'string' ? req.query.eventId : undefined;
      const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
      const parsedLimit =
        typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : undefined;
      const limit =
        typeof parsedLimit === 'number' && Number.isFinite(parsedLimit) && parsedLimit > 0
          ? Math.min(parsedLimit, 100)
          : undefined;

      const feed = await service.listStudentFeed(req.auth!.user.id, {
        filter: filterParam,
        eventId,
        cursor,
        limit,
      });
      sendSuccess(res, feed);
    } catch (error) {
      next(error);
    }
  });

  router.get(
    '/announcements/manage',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const clubId = typeof req.query.clubId === 'string' ? req.query.clubId : undefined;
        const eventId = typeof req.query.eventId === 'string' ? req.query.eventId : undefined;
        const items = await service.listManaged(getActor(req), {clubId, eventId});
        sendSuccess(res, items);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/announcements/preview-audience',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const rawAudience = req.body?.audienceType;
        if (rawAudience !== 'all_students' && rawAudience !== 'event_registrants') {
          throw new BusinessRuleError(
            'INVALID_AUDIENCE',
            'audienceType must be either "all_students" or "event_registrants".',
          );
        }
        const preview = await service.previewAudience(getActor(req), {
          audienceType: rawAudience,
          clubId: typeof req.body?.clubId === 'string' ? req.body.clubId : null,
          eventId: typeof req.body?.eventId === 'string' ? req.body.eventId : null,
        });
        sendSuccess(res, preview);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/announcements/:announcementId',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const item = await service.getStudentDetail(
          req.auth!.user.id,
          req.params.announcementId,
        );
        sendSuccess(res, item);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/announcements/:announcementId/read',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        await service.markRead(req.auth!.user.id, req.params.announcementId);
        sendSuccess(res, {read: true});
      } catch (error) {
        next(error);
      }
    },
  );

  // Publisher Creation, Lifecycle & Deletion
  router.post(
    '/announcements',
    requireAuth,
    validateBody(createAnnouncementSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const created = await service.create(getActor(req), req.body);
        sendSuccess(res, created, 201);
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/announcements/:announcementId',
    requireAuth,
    validateBody(updateAnnouncementSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const updated = await service.update(
          getActor(req),
          req.params.announcementId,
          req.body,
        );
        sendSuccess(res, updated);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/announcements/:announcementId/publish',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const published = await service.publish(getActor(req), req.params.announcementId);
        sendSuccess(res, published);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/announcements/:announcementId/unpublish',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const updated = await service.unpublish(getActor(req), req.params.announcementId);
        sendSuccess(res, updated);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/announcements/:announcementId/archive',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const updated = await service.archive(getActor(req), req.params.announcementId);
        sendSuccess(res, updated);
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    '/announcements/:announcementId',
    requireAuth,
    validateBody(deleteAnnouncementSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const deleted = await service.delete(
          getActor(req),
          req.params.announcementId,
          req.body?.reason,
        );
        sendSuccess(res, deleted);
      } catch (error) {
        next(error);
      }
    },
  );

  // Super Admin Institution-Wide Publishing Permission Grant / Revoke
  router.post(
    '/admin/clubs/:clubId/members/:membershipId/institution-publishing',
    requireSuperAdmin,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const grant = Boolean(req.body?.grant);
        const team = await adapter.getClubMemberships(req.params.clubId);
        const member = team.find((m) => m.id === req.params.membershipId);
        if (!member) {
          throw new NotFoundError('Club membership not found.');
        }

        const nextPerms = grant
          ? Array.from(
              new Set([...member.permissions, 'PUBLISH_INSTITUTION_ANNOUNCEMENTS' as const]),
            )
          : member.permissions.filter((p) => p !== 'PUBLISH_INSTITUTION_ANNOUNCEMENTS');

        const updated = await adapter.updateMembershipPermissions(
          req.params.clubId,
          req.params.membershipId,
          {permissions: nextPerms},
        );

        await Promise.resolve()
          .then(() =>
            adapter.appendAuditLog({
              actorId: req.auth!.user.id,
              actorName: req.auth!.user.name,
              actorContext: 'Super Admin',
              action: grant
                ? 'GRANTED_INSTITUTION_ANNOUNCEMENT_PERMISSION'
                : 'REVOKED_INSTITUTION_ANNOUNCEMENT_PERMISSION',
              targetType: 'membership',
              targetId: req.params.membershipId,
              targetLabel: `${member.userName || member.userId} (${member.clubName || req.params.clubId})`,
              details: `${grant ? 'Granted' : 'Revoked'} PUBLISH_INSTITUTION_ANNOUNCEMENTS.`,
            }),
          )
          .catch(() => undefined);

        sendSuccess(res, updated);
      } catch (error) {
        next(error);
      }
    },
  );

  // Notification Preferences & PWA Web Push
  router.get(
    '/notification-preferences',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const prefs = await service.getPreferences(req.auth!.user.id);
        sendSuccess(res, prefs);
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/notification-preferences',
    requireAuth,
    validateBody(updateNotificationPreferencesSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const prefs = await service.updatePreferences(
          {id: req.auth!.user.id, name: req.auth!.user.name},
          req.body,
        );
        sendSuccess(res, prefs);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/push/status',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const status = await service.getPushStatus(req.auth!.user.id);
        sendSuccess(res, status);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/push/subscribe',
    requireAuth,
    validateBody(pushSubscribeSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        await service.subscribePush(
          {id: req.auth!.user.id, name: req.auth!.user.name},
          {
            endpoint: req.body.endpoint,
            p256dh: req.body.keys.p256dh,
            auth: req.body.keys.auth,
            userAgent: req.headers['user-agent'],
          },
        );
        sendSuccess(res, {subscribed: true}, 201);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/push/unsubscribe',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const endpoint =
          typeof req.body?.endpoint === 'string' && req.body.endpoint.trim()
            ? req.body.endpoint.trim()
            : undefined;
        await service.unsubscribePush(
          {id: req.auth!.user.id, name: req.auth!.user.name},
          endpoint,
        );
        sendSuccess(res, {unsubscribed: true});
      } catch (error) {
        next(error);
      }
    },
  );

  void env;
  return router;
}