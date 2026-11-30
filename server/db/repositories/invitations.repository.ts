import {and, desc, eq, lte, or, sql} from 'drizzle-orm';
import {
  CLUB_ROLE_LABELS,
  DEFAULT_OFFICER_PERMISSIONS,
  MAX_CORE_SCANNERS_PER_CLUB,
  isClubOfficerRole,
  type CoreMemberPermission,
} from '../../../shared/constants/permissions.ts';
import type {
  ClubInvitation,
  ClubMembership,
  ClubRole,
  UserAccount,
} from '../../../shared/types/domain.ts';
import {env} from '../../config/env.ts';
import {isInstitutionalEmailAllowed} from '../../shared/auth/supabaseAuth.ts';
import {publicReadCache} from '../../shared/cache/publicReadCache.ts';
import {invitationMailer} from '../../shared/email/invitationMailer.ts';
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors/AppError.ts';
import {generateInvitationToken, hashInvitationToken} from '../../shared/utils/crypto.ts';
import {withRlsTransaction, type DbTx} from '../index.ts';
import {clubInvitations, clubMemberships, clubs, notifications, users} from '../schema.ts';
import {
  getPgErrorMessage,
  isPgUniqueViolation,
  isUuid,
  mapInvitationRow,
  mapMembershipRow,
  mapUserRow,
} from './mappers.ts';

function defaultTitleForRole(role: ClubRole): string {
  if (role === 'president') return 'President';
  if (role === 'vice_president') return 'Vice President';
  return 'Core Member';
}

export class InvitationsRepository {
  private getExpiresAt(): Date {
    return new Date(Date.now() + env.invitationTtlHours * 60 * 60 * 1000);
  }

  private async checkCoreScannerLimitTx(
    tx: DbTx,
    clubId: string,
    excludeUserId?: string,
  ): Promise<void> {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`scanner_limit:${clubId}`}))`,
    );
    const activeScanners = await tx
      .select({id: clubMemberships.id, userId: clubMemberships.userId})
      .from(clubMemberships)
      .where(
        and(
          eq(clubMemberships.clubId, clubId),
          eq(clubMemberships.membershipRole, 'core_member'),
          eq(clubMemberships.status, 'active'),
          sql`${clubMemberships.permissions} @> '["SCAN_ATTENDANCE"]'::jsonb`,
        ),
      );
    const count = excludeUserId
      ? activeScanners.filter((s) => s.userId !== excludeUserId).length
      : activeScanners.length;

    if (count >= MAX_CORE_SCANNERS_PER_CLUB) {
      throw new BusinessRuleError(
        'SCANNER_SLOT_LIMIT_EXCEEDED',
        `Maximum ${MAX_CORE_SCANNERS_PER_CLUB} active Core Members with QR scanning permission allowed per club.`,
        {limit: MAX_CORE_SCANNERS_PER_CLUB, activeCoreScanners: count},
      );
    }
  }

  async assignClubLeadership(input: {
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
  }> {
    if (!isUuid(input.clubId)) throw new NotFoundError('Club not found');
    const normalizedEmail = input.email.trim().toLowerCase();
    if (!normalizedEmail || !isInstitutionalEmailAllowed(normalizedEmail)) {
      throw new ValidationError(
        `Institutional email required (${env.institutionalEmailDomains.join(', ') || 'valid domain'})`,
      );
    }

    const title = input.title?.trim() || defaultTitleForRole(input.role);

    const outcome = await withRlsTransaction('leadership.assign', async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`club_leadership:${input.clubId}`}))`,
      );

      const [clubRow] = await tx.select().from(clubs).where(eq(clubs.id, input.clubId)).limit(1);
      if (!clubRow) throw new NotFoundError('Club not found');

      const [existingLeader] = await tx
        .select()
        .from(clubMemberships)
        .where(
          and(
            eq(clubMemberships.clubId, input.clubId),
            eq(clubMemberships.membershipRole, input.role),
            eq(clubMemberships.status, 'active'),
          ),
        )
        .limit(1);

      const [targetUser] = await tx
        .select()
        .from(users)
        .where(eq(users.normalizedEmail, normalizedEmail))
        .limit(1);

      if (existingLeader && existingLeader.userId !== targetUser?.id && !input.replaceExisting) {
        throw new ConflictError(
          `This club already has an active ${defaultTitleForRole(input.role)}. Enable replaceExisting to transfer leadership.`,
        );
      }

      if (targetUser && input.sendInvitation === false) {
        let replacedUserId: string | null = null;
        if (existingLeader && existingLeader.userId !== targetUser.id && input.replaceExisting) {
          await tx
            .update(clubMemberships)
            .set({status: 'inactive', updatedAt: new Date()})
            .where(eq(clubMemberships.id, existingLeader.id));
          replacedUserId = existingLeader.userId;
        }

        const [upserted] = await tx
          .insert(clubMemberships)
          .values({
            clubId: input.clubId,
            userId: targetUser.id,
            membershipRole: input.role,
            title,
            permissions: [...DEFAULT_OFFICER_PERMISSIONS],
            status: 'active',
            assignedBy: isUuid(input.actorUserId) ? input.actorUserId : null,
          })
          .onConflictDoUpdate({
            target: [clubMemberships.userId, clubMemberships.clubId],
            set: {
              membershipRole: input.role,
              title,
              permissions: [...DEFAULT_OFFICER_PERMISSIONS],
              status: 'active',
              assignedBy: isUuid(input.actorUserId) ? input.actorUserId : null,
              updatedAt: new Date(),
            },
          })
          .returning();

        await tx.insert(notifications).values({
          userId: targetUser.id,
          type: 'club',
          title: `Leadership Assigned: ${clubRow.name}`,
          message: `You were assigned as ${title} (${defaultTitleForRole(input.role)}) for ${clubRow.name}.`,
          link: '/app/club-admin/profile',
        });

        return {
          mode: 'assigned' as const,
          membership: mapMembershipRow(upserted, {
            clubName: clubRow.name,
            userName: targetUser.displayName,
            userEmail: targetUser.email,
          }),
          replacedUserId,
        };
      }

      const now = new Date();
      await tx
        .update(clubInvitations)
        .set({status: 'revoked', revokedAt: now, updatedAt: now})
        .where(
          and(
            eq(clubInvitations.clubId, input.clubId),
            eq(clubInvitations.status, 'pending'),
            or(
              eq(clubInvitations.intendedRole, input.role),
              eq(clubInvitations.normalizedEmail, normalizedEmail),
            ),
          ),
        );

      const rawToken = generateInvitationToken();
      const tokenHash = hashInvitationToken(rawToken);
      const expiresAt = this.getExpiresAt();
      const deliveryMode = invitationMailer.getDeliveryMode();

      const [inserted] = await tx
        .insert(clubInvitations)
        .values({
          clubId: input.clubId,
          inviterUserId: isUuid(input.actorUserId) ? input.actorUserId : null,
          inviteeEmail: input.email.trim(),
          normalizedEmail,
          intendedRole: input.role,
          title,
          personalMessage: input.personalMessage?.trim() || '',
          permissions: [...DEFAULT_OFFICER_PERMISSIONS],
          tokenHash,
          status: 'pending',
          deliveryMode,
          expiresAt,
        })
        .returning();

      if (targetUser) {
        await tx.insert(notifications).values({
          userId: targetUser.id,
          type: 'invitation',
          title: `Club Invitation: ${clubRow.name}`,
          message: `You have been invited to join ${clubRow.name} as ${defaultTitleForRole(input.role)}. Open Invitations to accept.`,
          link: '/app/student/invitations',
          dedupeKey: `invite:${inserted.id}`,
        });
      }

      return {
        mode: 'invited' as const,
        invitation: mapInvitationRow(inserted, {
          clubName: clubRow.name,
          clubLogoUrl: clubRow.logoUrl,
        }),
        rawToken,
        clubName: clubRow.name,
        replacedUserId:
          existingLeader && existingLeader.userId !== targetUser?.id
            ? existingLeader.userId
            : null,
      };
    });

    if (outcome.mode === 'invited' && outcome.invitation) {
      await invitationMailer.sendClubInvitation({
        invitationId: outcome.invitation.id,
        clubId: input.clubId,
        clubName: outcome.clubName,
        toEmail: outcome.invitation.inviteeEmail,
        intendedRole: outcome.invitation.intendedRole,
        title: outcome.invitation.title,
        token: outcome.rawToken,
        expiresAt: outcome.invitation.expiresAt,
      });
    }

    publicReadCache.invalidateClubs();
    return {
      mode: outcome.mode,
      membership: outcome.membership,
      invitation: outcome.invitation,
      replacedUserId: outcome.replacedUserId,
    };
  }

  async createClubInvitation(input: {
    clubId: string;
    email: string;
    role: ClubRole;
    title?: string;
    personalMessage?: string;
    permissions: CoreMemberPermission[];
    inviterUserId: string;
    replaceExisting?: boolean;
  }): Promise<ClubInvitation> {
    if (!isUuid(input.clubId)) throw new NotFoundError('Club not found');
    const normalizedEmail = input.email.trim().toLowerCase();
    if (!normalizedEmail || !isInstitutionalEmailAllowed(normalizedEmail)) {
      throw new ValidationError(
        `Institutional email required (${env.institutionalEmailDomains.join(', ') || 'valid domain'})`,
      );
    }

    const effectivePermissions: CoreMemberPermission[] = isClubOfficerRole(input.role)
      ? [...DEFAULT_OFFICER_PERMISSIONS]
      : input.permissions.filter((p) => p !== 'PUBLISH_INSTITUTION_ANNOUNCEMENTS');
    const title = input.title?.trim() || defaultTitleForRole(input.role);

    const created = await withRlsTransaction('invitations.create', async (tx) => {
      const [clubRow] = await tx.select().from(clubs).where(eq(clubs.id, input.clubId)).limit(1);
      if (!clubRow) throw new NotFoundError('Club not found');

      if (isClubOfficerRole(input.role)) {
        const [existingLeader] = await tx
          .select({id: clubMemberships.id})
          .from(clubMemberships)
          .where(
            and(
              eq(clubMemberships.clubId, input.clubId),
              eq(clubMemberships.membershipRole, input.role),
              eq(clubMemberships.status, 'active'),
            ),
          )
          .limit(1);
        if (existingLeader && !input.replaceExisting) {
          throw new ConflictError(
            `This club already has an active ${defaultTitleForRole(input.role)}. Replace existing leadership to issue a new invite.`,
          );
        }
      }

      if (
        input.role === 'core_member' &&
        effectivePermissions.includes('SCAN_ATTENDANCE')
      ) {
        await this.checkCoreScannerLimitTx(tx, input.clubId);
      }

      const now = new Date();
      await tx
        .update(clubInvitations)
        .set({status: 'revoked', revokedAt: now, updatedAt: now})
        .where(
          and(
            eq(clubInvitations.clubId, input.clubId),
            eq(clubInvitations.status, 'pending'),
            or(
              eq(clubInvitations.normalizedEmail, normalizedEmail),
              isClubOfficerRole(input.role)
                ? eq(clubInvitations.intendedRole, input.role)
                : sql`false`,
            ),
          ),
        );

      const rawToken = generateInvitationToken();
      const tokenHash = hashInvitationToken(rawToken);
      const expiresAt = this.getExpiresAt();
      const deliveryMode = invitationMailer.getDeliveryMode();

      const [inserted] = await tx
        .insert(clubInvitations)
        .values({
          clubId: input.clubId,
          inviterUserId: isUuid(input.inviterUserId) ? input.inviterUserId : null,
          inviteeEmail: input.email.trim(),
          normalizedEmail,
          intendedRole: input.role,
          title,
          personalMessage: input.personalMessage?.trim() || '',
          permissions: effectivePermissions,
          tokenHash,
          status: 'pending',
          deliveryMode,
          expiresAt,
        })
        .returning();

      const [targetUser] = await tx
        .select({id: users.id})
        .from(users)
        .where(eq(users.normalizedEmail, normalizedEmail))
        .limit(1);

      if (targetUser) {
        await tx.insert(notifications).values({
          userId: targetUser.id,
          type: 'invitation',
          title: `Club Invitation: ${clubRow.name}`,
          message: `You have been invited to join ${clubRow.name} as ${defaultTitleForRole(input.role)} (${title}).`,
          link: '/app/student/invitations',
          dedupeKey: `invite:${inserted.id}`,
        });
      }

      return {
        invitation: mapInvitationRow(inserted, {
          clubName: clubRow.name,
          clubLogoUrl: clubRow.logoUrl,
        }),
        rawToken,
        clubName: clubRow.name,
      };
    });

    await invitationMailer.sendClubInvitation({
      invitationId: created.invitation.id,
      clubId: input.clubId,
      clubName: created.clubName,
      toEmail: created.invitation.inviteeEmail,
      intendedRole: created.invitation.intendedRole,
      title: created.invitation.title,
      token: created.rawToken,
      expiresAt: created.invitation.expiresAt,
    });

    return created.invitation;
  }

  async listInvitationsForEmail(email: string): Promise<ClubInvitation[]> {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return [];

    return withRlsTransaction(
      'invitations.listForStudentEmail',
      async (tx) => {
        const now = new Date();
        await tx
          .update(clubInvitations)
          .set({status: 'expired', updatedAt: now})
          .where(
            and(
              eq(clubInvitations.normalizedEmail, normalizedEmail),
              eq(clubInvitations.status, 'pending'),
              lte(clubInvitations.expiresAt, now),
            ),
          );

        const rows = await tx
          .select({
            inv: clubInvitations,
            clubName: clubs.name,
            clubLogoUrl: clubs.logoUrl,
            inviterName: users.displayName,
          })
          .from(clubInvitations)
          .innerJoin(clubs, eq(clubInvitations.clubId, clubs.id))
          .leftJoin(users, eq(clubInvitations.inviterUserId, users.id))
          .where(eq(clubInvitations.normalizedEmail, normalizedEmail))
          .orderBy(desc(clubInvitations.createdAt));

        return rows.map((r) =>
          mapInvitationRow(r.inv, {
            clubName: r.clubName,
            clubLogoUrl: r.clubLogoUrl,
            inviterName: r.inviterName ?? undefined,
          }),
        );
      },
      {globalRole: 'invitation_activator'},
    );
  }

  async listClubInvitations(clubId: string): Promise<ClubInvitation[]> {
    if (!isUuid(clubId)) return [];
    return withRlsTransaction('invitations.listForClub', async (tx) => {
      const rows = await tx
        .select({
          inv: clubInvitations,
          clubName: clubs.name,
          clubLogoUrl: clubs.logoUrl,
          inviterName: users.displayName,
        })
        .from(clubInvitations)
        .innerJoin(clubs, eq(clubInvitations.clubId, clubs.id))
        .leftJoin(users, eq(clubInvitations.inviterUserId, users.id))
        .where(eq(clubInvitations.clubId, clubId))
        .orderBy(desc(clubInvitations.createdAt));

      return rows.map((r) =>
        mapInvitationRow(r.inv, {
          clubName: r.clubName,
          clubLogoUrl: r.clubLogoUrl,
          inviterName: r.inviterName ?? undefined,
        }),
      );
    });
  }

  async resendClubInvitation(
    clubId: string,
    invitationId: string,
    actorUserId: string,
  ): Promise<ClubInvitation> {
    if (!isUuid(clubId) || !isUuid(invitationId)) {
      throw new NotFoundError('Invitation not found');
    }

    const updated = await withRlsTransaction('invitations.resend', async (tx) => {
      const [existing] = await tx
        .select()
        .from(clubInvitations)
        .where(and(eq(clubInvitations.id, invitationId), eq(clubInvitations.clubId, clubId)))
        .limit(1);

      if (!existing) throw new NotFoundError('Invitation not found');
      if (existing.status === 'accepted') {
        throw new ConflictError('Accepted invitations cannot be resent');
      }
      if (existing.status === 'revoked') {
        throw new BusinessRuleError('INVITATION_REVOKED', 'Revoked invitations cannot be resent');
      }

      const [clubRow] = await tx.select().from(clubs).where(eq(clubs.id, clubId)).limit(1);
      if (!clubRow) throw new NotFoundError('Club not found');

      const rawToken = generateInvitationToken();
      const tokenHash = hashInvitationToken(rawToken);
      const expiresAt = this.getExpiresAt();
      const deliveryMode = invitationMailer.getDeliveryMode();

      const [saved] = await tx
        .update(clubInvitations)
        .set({
          tokenHash,
          status: 'pending',
          deliveryMode,
          expiresAt,
          inviterUserId: isUuid(actorUserId) ? actorUserId : existing.inviterUserId,
          updatedAt: new Date(),
        })
        .where(eq(clubInvitations.id, invitationId))
        .returning();

      return {
        invitation: mapInvitationRow(saved, {
          clubName: clubRow.name,
          clubLogoUrl: clubRow.logoUrl,
        }),
        rawToken,
        clubName: clubRow.name,
      };
    });

    await invitationMailer.sendClubInvitation({
      invitationId: updated.invitation.id,
      clubId,
      clubName: updated.clubName,
      toEmail: updated.invitation.inviteeEmail,
      intendedRole: updated.invitation.intendedRole,
      title: updated.invitation.title,
      token: updated.rawToken,
      expiresAt: updated.invitation.expiresAt,
    });

    return updated.invitation;
  }

  async revokeClubInvitation(
    clubId: string,
    invitationId: string,
    actorUserId: string,
  ): Promise<ClubInvitation | null> {
    if (!isUuid(clubId) || !isUuid(invitationId)) return null;
    return withRlsTransaction('invitations.revoke', async (tx) => {
      const [existing] = await tx
        .select()
        .from(clubInvitations)
        .where(and(eq(clubInvitations.id, invitationId), eq(clubInvitations.clubId, clubId)))
        .limit(1);
      if (!existing) return null;
      if (existing.status === 'accepted') {
        throw new ConflictError('An accepted invitation cannot be revoked');
      }

      const now = new Date();
      const [updated] = await tx
        .update(clubInvitations)
        .set({
          status: 'revoked',
          revokedAt: now,
          revokedBy: isUuid(actorUserId) ? actorUserId : null,
          updatedAt: now,
        })
        .where(eq(clubInvitations.id, invitationId))
        .returning();

      return mapInvitationRow(updated);
    });
  }

  async previewInvitation(token: string): Promise<{
    invitation: ClubInvitation;
    clubName: string;
    clubSlug: string;
    hasExistingAccount: boolean;
  }> {
    const tokenHash = hashInvitationToken(token);
    return withRlsTransaction(
      'invitations.preview',
      async (tx) => {
        const rows = await tx
          .select({
            inv: clubInvitations,
            clubName: clubs.name,
            clubLogoUrl: clubs.logoUrl,
            clubSlug: clubs.slug,
          })
          .from(clubInvitations)
          .innerJoin(clubs, eq(clubInvitations.clubId, clubs.id))
          .where(eq(clubInvitations.tokenHash, tokenHash))
          .limit(1);

        const found = rows[0];
        if (!found) {
          throw new NotFoundError('Invitation link is invalid or has been replaced');
        }

        const mapped = mapInvitationRow(found.inv, {
          clubName: found.clubName,
          clubLogoUrl: found.clubLogoUrl,
        });
        const [existingUser] = await tx
          .select({id: users.id})
          .from(users)
          .where(eq(users.normalizedEmail, found.inv.normalizedEmail))
          .limit(1);

        return {
          invitation: mapped,
          clubName: found.clubName,
          clubSlug: found.clubSlug,
          hasExistingAccount: Boolean(existingUser),
        };
      },
      {globalRole: 'invitation_activator'},
    );
  }

  private async executeInvitationAcceptanceTx(
    tx: DbTx,
    inv: typeof clubInvitations.$inferSelect,
    actor: {
      authUserId?: string;
      userId?: string;
      email: string;
      name?: string;
      department?: string;
      yearOfStudy?: string;
      emailVerified: boolean;
      isBootstrapSuperAdmin: boolean;
    },
  ): Promise<{
    invitation: ClubInvitation;
    membership: ClubMembership;
    user: UserAccount;
  }> {
    const normalizedEmail = actor.email.trim().toLowerCase();

    if (inv.status === 'revoked') {
      throw new BusinessRuleError('INVITATION_REVOKED', 'This invitation has been revoked');
    }
    if (inv.status === 'declined') {
      throw new BusinessRuleError('INVITATION_DECLINED', 'This invitation has already been declined');
    }
    if (inv.status === 'accepted') {
      throw new ConflictError('This invitation has already been accepted');
    }
    if (inv.expiresAt.getTime() <= Date.now() || inv.status === 'expired') {
      await tx
        .update(clubInvitations)
        .set({status: 'expired', updatedAt: new Date()})
        .where(eq(clubInvitations.id, inv.id));
      throw new BusinessRuleError('INVITATION_EXPIRED', 'This invitation has expired');
    }

    if (inv.normalizedEmail !== normalizedEmail) {
      throw new ForbiddenError(
        `This invitation was issued to ${inv.inviteeEmail}. Sign in with that institutional email to accept.`,
      );
    }

    const existingUsers = await tx
      .select()
      .from(users)
      .where(
        or(
          actor.userId && isUuid(actor.userId) ? eq(users.id, actor.userId) : sql`false`,
          actor.authUserId && isUuid(actor.authUserId)
            ? eq(users.authUserId, actor.authUserId)
            : sql`false`,
          eq(users.normalizedEmail, normalizedEmail),
        ),
      )
      .limit(1);

    let userRow: typeof users.$inferSelect;
    if (existingUsers[0]) {
      const row = existingUsers[0];
      const [updatedUser] = await tx
        .update(users)
        .set({
          authUserId:
            actor.authUserId && isUuid(actor.authUserId) ? actor.authUserId : row.authUserId,
          displayName: actor.name?.trim() || row.displayName,
          department: actor.department?.trim() || row.department,
          yearOfStudy: actor.yearOfStudy?.trim() || row.yearOfStudy,
          emailVerifiedAt: row.emailVerifiedAt || new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.id, row.id))
        .returning();
      userRow = updatedUser;
    } else {
      if (!actor.authUserId || !isUuid(actor.authUserId)) {
        throw new NotFoundError('Authenticated user profile not found');
      }
      const displayName =
        actor.name?.trim() ||
        normalizedEmail
          .split('@')[0]
          .replace(/[._-]+/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase());
      const studentCode = `STU-${new Date().getFullYear()}-${actor.authUserId.slice(0, 6).toUpperCase()}`;
      const [insertedUser] = await tx
        .insert(users)
        .values({
          authUserId: actor.authUserId,
          email: actor.email.trim(),
          normalizedEmail,
          displayName,
          department: actor.department?.trim() || 'Computer Science & Engineering',
          yearOfStudy: actor.yearOfStudy?.trim() || 'Undergraduate',
          studentId: studentCode,
          globalRole: actor.isBootstrapSuperAdmin ? 'super_admin' : 'user',
          accountStatus: 'active',
          emailVerifiedAt: new Date(),
        })
        .returning();
      userRow = insertedUser;
    }

    const [clubRow] = await tx.select().from(clubs).where(eq(clubs.id, inv.clubId)).limit(1);
    if (!clubRow) throw new NotFoundError('Club not found');
    if (clubRow.status !== 'active') {
      throw new BusinessRuleError(
        'CLUB_NOT_ACTIVE',
        `Cannot accept invitation because ${clubRow.name} is currently ${clubRow.status.replace('_', ' ')}`,
      );
    }

    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`club_invite_accept:${inv.clubId}`}))`,
    );

    const intendedRole = inv.intendedRole as ClubRole;
    if (isClubOfficerRole(intendedRole)) {
      const [currentHolder] = await tx
        .select()
        .from(clubMemberships)
        .where(
          and(
            eq(clubMemberships.clubId, inv.clubId),
            eq(clubMemberships.membershipRole, intendedRole),
            eq(clubMemberships.status, 'active'),
          ),
        )
        .limit(1);
      if (currentHolder && currentHolder.userId !== userRow.id) {
        await tx
          .update(clubMemberships)
          .set({status: 'inactive', updatedAt: new Date()})
          .where(eq(clubMemberships.id, currentHolder.id));
      }
    }

    const effectivePermissions: CoreMemberPermission[] = isClubOfficerRole(intendedRole)
      ? [...DEFAULT_OFFICER_PERMISSIONS]
      : ((inv.permissions || []) as CoreMemberPermission[]);

    if (
      intendedRole === 'core_member' &&
      effectivePermissions.includes('SCAN_ATTENDANCE')
    ) {
      await this.checkCoreScannerLimitTx(tx, inv.clubId, userRow.id);
    }

    let membershipRow: typeof clubMemberships.$inferSelect;
    try {
      const [upserted] = await tx
        .insert(clubMemberships)
        .values({
          clubId: inv.clubId,
          userId: userRow.id,
          membershipRole: intendedRole,
          title: inv.title,
          permissions: effectivePermissions,
          status: 'active',
          assignedBy: inv.inviterUserId,
        })
        .onConflictDoUpdate({
          target: [clubMemberships.userId, clubMemberships.clubId],
          set: {
            membershipRole: intendedRole,
            title: inv.title,
            permissions: effectivePermissions,
            status: 'active',
            assignedBy: inv.inviterUserId,
            updatedAt: new Date(),
          },
        })
        .returning();
      membershipRow = upserted;
    } catch (err: unknown) {
      const msg = getPgErrorMessage(err);
      if (msg.includes('SCANNER_SLOT_LIMIT_EXCEEDED')) {
        throw new BusinessRuleError(
          'SCANNER_SLOT_LIMIT_EXCEEDED',
          `Maximum ${MAX_CORE_SCANNERS_PER_CLUB} active Core Members with QR scanning permission allowed per club.`,
        );
      }
      if (isPgUniqueViolation(err)) {
        throw new ConflictError('Role conflict while activating club membership');
      }
      throw err;
    }

    const now = new Date();
    const [acceptedInv] = await tx
      .update(clubInvitations)
      .set({
        status: 'accepted',
        acceptedAt: now,
        acceptedUserId: userRow.id,
        updatedAt: now,
      })
      .where(eq(clubInvitations.id, inv.id))
      .returning();

    await tx.insert(notifications).values({
      userId: userRow.id,
      type: 'club',
      title: `Invitation Accepted: ${clubRow.name}`,
      message: `You are now active as ${inv.title} (${defaultTitleForRole(intendedRole)}) for ${clubRow.name}.`,
      link: isClubOfficerRole(intendedRole)
        ? '/app/club-admin/dashboard'
        : '/app/core/dashboard',
      dedupeKey: `invite-accepted:${inv.id}:${userRow.id}`,
    });

    if (inv.inviterUserId && inv.inviterUserId !== userRow.id) {
      await tx.insert(notifications).values({
        userId: inv.inviterUserId,
        type: 'invitation',
        title: `Invitation Accepted · ${clubRow.name}`,
        message: `${userRow.displayName} accepted the ${CLUB_ROLE_LABELS[intendedRole]} invitation for ${clubRow.name}.`,
        link: '/app/club-admin/team',
        dedupeKey: `invite-accepted-inviter:${inv.id}:${inv.inviterUserId}`,
      });
    }

    return {
      invitation: mapInvitationRow(acceptedInv, {
        clubName: clubRow.name,
        clubLogoUrl: clubRow.logoUrl,
      }),
      membership: mapMembershipRow(membershipRow, {
        clubName: clubRow.name,
        userName: userRow.displayName,
        userEmail: userRow.email,
      }),
      user: mapUserRow(userRow),
    };
  }

  async acceptInvitation(input: {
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
  }> {
    if (!input.emailVerified) {
      throw new ForbiddenError('Verify your institutional email before accepting this invitation');
    }
    const normalizedEmail = input.email.trim().toLowerCase();
    if (!isInstitutionalEmailAllowed(normalizedEmail)) {
      throw new ForbiddenError('Only institutional accounts may accept club invitations');
    }

    const tokenHash = hashInvitationToken(input.token);

    const result = await withRlsTransaction(
      'invitations.accept',
      async (tx) => {
        const lockedInvites = await tx
          .select()
          .from(clubInvitations)
          .where(eq(clubInvitations.tokenHash, tokenHash))
          .for('update')
          .limit(1);

        const inv = lockedInvites[0];
        if (!inv) {
          throw new NotFoundError('Invitation link is invalid or has been superseded');
        }

        return this.executeInvitationAcceptanceTx(tx, inv, {
          authUserId: input.authUserId,
          email: input.email,
          name: input.name,
          department: input.department,
          yearOfStudy: input.yearOfStudy,
          emailVerified: input.emailVerified,
          isBootstrapSuperAdmin: input.isBootstrapSuperAdmin,
        });
      },
      {globalRole: 'invitation_activator'},
    );

    publicReadCache.invalidateClubs();
    return result;
  }

  async acceptInvitationById(input: {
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
  }> {
    if (!isUuid(input.invitationId)) {
      throw new NotFoundError('Invitation not found');
    }
    if (!input.emailVerified && !input.isBootstrapSuperAdmin) {
      throw new ForbiddenError('Verify your institutional email before accepting this invitation');
    }

    const result = await withRlsTransaction(
      'invitations.acceptById',
      async (tx) => {
        const lockedInvites = await tx
          .select()
          .from(clubInvitations)
          .where(eq(clubInvitations.id, input.invitationId))
          .for('update')
          .limit(1);

        const inv = lockedInvites[0];
        if (!inv) {
          throw new NotFoundError('Invitation not found');
        }

        return this.executeInvitationAcceptanceTx(tx, inv, {
          userId: input.userId,
          email: input.email,
          name: input.name,
          department: input.department,
          yearOfStudy: input.yearOfStudy,
          emailVerified: input.emailVerified,
          isBootstrapSuperAdmin: input.isBootstrapSuperAdmin,
        });
      },
      {globalRole: 'invitation_activator'},
    );

    publicReadCache.invalidateClubs();
    return result;
  }

  async declineInvitationById(input: {
    invitationId: string;
    userId: string;
    email: string;
    userName: string;
  }): Promise<ClubInvitation> {
    if (!isUuid(input.invitationId)) {
      throw new NotFoundError('Invitation not found');
    }
    const normalizedEmail = input.email.trim().toLowerCase();

    return withRlsTransaction(
      'invitations.declineById',
      async (tx) => {
        const lockedInvites = await tx
          .select()
          .from(clubInvitations)
          .where(eq(clubInvitations.id, input.invitationId))
          .for('update')
          .limit(1);

        const inv = lockedInvites[0];
        if (!inv) throw new NotFoundError('Invitation not found');

        if (inv.normalizedEmail !== normalizedEmail) {
          throw new ForbiddenError('You can only decline invitations addressed to your account');
        }
        if (inv.status === 'accepted') {
          throw new ConflictError('Accepted invitations cannot be declined');
        }
        if (inv.status === 'revoked') {
          throw new BusinessRuleError('INVITATION_REVOKED', 'This invitation has been revoked');
        }
        if (inv.status === 'declined') {
          return mapInvitationRow(inv);
        }
        if (inv.expiresAt.getTime() <= Date.now() || inv.status === 'expired') {
          await tx
            .update(clubInvitations)
            .set({status: 'expired', updatedAt: new Date()})
            .where(eq(clubInvitations.id, inv.id));
          throw new BusinessRuleError('INVITATION_EXPIRED', 'This invitation has already expired');
        }

        const [clubRow] = await tx.select().from(clubs).where(eq(clubs.id, inv.clubId)).limit(1);
        const now = new Date();
        const [declined] = await tx
          .update(clubInvitations)
          .set({
            status: 'declined',
            declinedAt: now,
            updatedAt: now,
          })
          .where(eq(clubInvitations.id, inv.id))
          .returning();

        if (inv.inviterUserId && inv.inviterUserId !== input.userId) {
          await tx.insert(notifications).values({
            userId: inv.inviterUserId,
            type: 'invitation',
            title: `Invitation Declined · ${clubRow?.name || 'Club'}`,
            message: `${input.userName} declined the ${CLUB_ROLE_LABELS[inv.intendedRole as ClubRole] || inv.intendedRole} invitation.`,
            link: '/app/club-admin/team',
            dedupeKey: `invite-declined:${inv.id}:${inv.inviterUserId}`,
          });
        }

        return mapInvitationRow(declined, {
          clubName: clubRow?.name,
          clubLogoUrl: clubRow?.logoUrl,
        });
      },
      {globalRole: 'invitation_activator'},
    );
  }
}