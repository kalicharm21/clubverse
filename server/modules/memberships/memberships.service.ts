import {
  CLUB_ROLE_LABELS,
  isClubOfficerRole,
} from '../../../shared/constants/permissions.ts';
import type {
  ClubFollow,
  ClubInvitation,
  ClubMembership,
  CoreMemberPermission,
  UserAccount,
} from '../../../shared/types/domain.ts';
import type {DataAdapter} from '../../adapters/DataAdapter.ts';
import {
  BusinessRuleError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors/AppError.ts';

export class MembershipsService {
  constructor(private readonly adapter: DataAdapter) {}

  async getMyMembershipsAndFollows(userId: string): Promise<{
    memberships: ClubMembership[];
    follows: ClubFollow[];
  }> {
    const [memberships, follows] = await Promise.all([
      this.adapter.getMembershipsForUser(userId),
      this.adapter.getFollowsForUser(userId),
    ]);
    return {memberships, follows};
  }

  async followClub(
    actor: {id: string; name: string},
    clubId: string,
  ): Promise<ClubFollow> {
    const follow = await this.adapter.followClub(actor.id, clubId);
    await this.adapter.appendAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorContext: 'Student',
      action: 'FOLLOWED_CLUB',
      targetType: 'club',
      targetId: clubId,
      targetLabel: clubId,
      details: 'Followed club toward active 2-club limit.',
    });
    return follow;
  }

  async unfollowClub(
    actor: {id: string; name: string},
    clubId: string,
  ): Promise<void> {
    const removed = await this.adapter.unfollowClub(actor.id, clubId);
    if (!removed) throw new NotFoundError('Follow record not found');
    await this.adapter.appendAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorContext: 'Student',
      action: 'UNFOLLOWED_CLUB',
      targetType: 'club',
      targetId: clubId,
      targetLabel: clubId,
      details: 'Unfollowed club and released follow slot.',
    });
  }

  // --- Student Invitation Centre ---

  async listMyInvitations(user: {id: string; email: string}): Promise<ClubInvitation[]> {
    return this.adapter.listInvitationsForEmail(user.email);
  }

  async getMyPendingInvitationCount(user: {id: string; email: string}): Promise<number> {
    const invitations = await this.adapter.listInvitationsForEmail(user.email);
    const now = Date.now();
    return invitations.filter(
      (inv) => inv.status === 'pending' && new Date(inv.expiresAt).getTime() > now,
    ).length;
  }

  async previewInvitation(token: string) {
    if (!token || token.trim().length < 16) {
      throw new BusinessRuleError('INVALID_INVITATION_TOKEN', 'Invalid or missing invitation token');
    }
    return this.adapter.previewInvitation(token.trim());
  }

  async acceptTokenizedInvitation(
    actor: {
      id: string;
      email: string;
      name: string;
      department: string;
      yearOfStudy: string;
      emailVerified: boolean;
      isSuperAdmin: boolean;
    },
    input: {
      token: string;
      name?: string;
      department?: string;
      yearOfStudy?: string;
    },
  ): Promise<{
    invitation: ClubInvitation;
    membership: ClubMembership;
    user: UserAccount;
  }> {
    if (!actor.emailVerified && !actor.isSuperAdmin) {
      throw new ForbiddenError(
        'Verify your institutional email address before accepting club invitations.',
      );
    }

    const result = await this.adapter.acceptInvitation({
      token: input.token,
      authUserId: actor.id,
      email: actor.email,
      name: input.name || actor.name,
      department: input.department || actor.department,
      yearOfStudy: input.yearOfStudy || actor.yearOfStudy,
      emailVerified: actor.emailVerified,
      isBootstrapSuperAdmin: actor.isSuperAdmin,
    });

    await this.adapter.appendAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorContext: 'Student',
      action: 'ACCEPTED_CLUB_INVITATION',
      targetType: 'invitation',
      targetId: result.invitation.id,
      targetLabel: `${result.membership.clubName || result.invitation.clubId} (${result.membership.role})`,
      details: `Accepted invitation via token and activated ${CLUB_ROLE_LABELS[result.membership.role]} membership.`,
    });

    return result;
  }

  async acceptMyInvitation(
    actor: {
      id: string;
      email: string;
      name: string;
      department: string;
      yearOfStudy: string;
      emailVerified: boolean;
      isSuperAdmin: boolean;
    },
    invitationId: string,
  ): Promise<{
    invitation: ClubInvitation;
    membership: ClubMembership;
    user: UserAccount;
  }> {
    if (!actor.emailVerified && !actor.isSuperAdmin) {
      throw new ForbiddenError(
        'Verify your institutional email address before accepting club invitations.',
      );
    }

    const result = await this.adapter.acceptInvitationById({
      invitationId,
      userId: actor.id,
      email: actor.email,
      name: actor.name,
      department: actor.department,
      yearOfStudy: actor.yearOfStudy,
      emailVerified: actor.emailVerified,
      isBootstrapSuperAdmin: actor.isSuperAdmin,
    });

    await this.adapter.appendAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorContext: 'Student',
      action: 'ACCEPTED_CLUB_INVITATION',
      targetType: 'invitation',
      targetId: result.invitation.id,
      targetLabel: `${result.membership.clubName || result.invitation.clubId} (${result.membership.role})`,
      details: `Accepted invitation in Student Invitation Centre and activated ${CLUB_ROLE_LABELS[result.membership.role]} membership.`,
    });

    return result;
  }

  async declineMyInvitation(
    actor: {id: string; email: string; name: string},
    invitationId: string,
  ): Promise<ClubInvitation> {
    const declined = await this.adapter.declineInvitationById({
      invitationId,
      userId: actor.id,
      email: actor.email,
      userName: actor.name,
    });

    await this.adapter.appendAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorContext: 'Student',
      action: 'DECLINED_CLUB_INVITATION',
      targetType: 'invitation',
      targetId: declined.id,
      targetLabel: `${declined.clubName || declined.clubId} (${declined.intendedRole})`,
      details: 'Declined pending club invitation from Student Invitation Centre.',
    });

    return declined;
  }

  // --- Club Officer & Super Admin Invitation Management ---

  async listClubInvitations(clubId: string): Promise<ClubInvitation[]> {
    return this.adapter.listClubInvitations(clubId);
  }

  async createClubInvitation(
    clubId: string,
    actor: {
      id: string;
      name: string;
      isSuperAdmin: boolean;
      memberships: ClubMembership[];
    },
    input: {
      email: string;
      role: ClubMembership['role'];
      title?: string;
      personalMessage?: string;
      permissions: CoreMemberPermission[];
      replaceExisting?: boolean;
    },
  ): Promise<ClubInvitation> {
    if (!actor.isSuperAdmin) {
      const actorMembership = actor.memberships.find((m) => m.clubId === clubId);
      if (!actorMembership || !isClubOfficerRole(actorMembership.role)) {
        throw new ForbiddenError(
          'Only a Club President, Vice President, or Super Admin can send club invitations',
        );
      }
      if (isClubOfficerRole(input.role)) {
        throw new ForbiddenError(
          'Only a Super Admin can invite or appoint a Club President or Vice President',
        );
      }
      if (input.permissions.includes('PUBLISH_INSTITUTION_ANNOUNCEMENTS')) {
        throw new ForbiddenError(
          'Institution-wide announcement permission can only be granted by a Super Admin',
        );
      }
    }

    const created = await this.adapter.createClubInvitation({
      clubId,
      email: input.email,
      role: input.role,
      title: input.title,
      personalMessage: input.personalMessage,
      permissions: input.permissions,
      replaceExisting: input.replaceExisting,
      inviterUserId: actor.id,
    });

    await this.adapter.appendAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorContext: actor.isSuperAdmin
        ? 'Super Admin'
        : `Club Leadership · ${created.clubName || clubId}`,
      action: 'CREATED_CLUB_INVITATION',
      targetType: 'invitation',
      targetId: created.id,
      targetLabel: `${created.inviteeEmail} (${created.intendedRole})`,
      details: `Sent ${CLUB_ROLE_LABELS[created.intendedRole]} invitation for ${created.clubName || clubId}.`,
    });

    return created;
  }

  async resendClubInvitation(
    clubId: string,
    invitationId: string,
    actor: {id: string; name: string},
  ): Promise<ClubInvitation> {
    const existing = (await this.adapter.listClubInvitations(clubId)).find(
      (i) => i.id === invitationId,
    );
    if (!existing) {
      throw new NotFoundError('Club invitation not found');
    }

    const resent = await this.adapter.resendClubInvitation(clubId, invitationId, actor.id);

    await this.adapter.appendAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorContext: `Club Leadership · ${clubId}`,
      action: 'RESENT_CLUB_INVITATION',
      targetType: 'invitation',
      targetId: invitationId,
      targetLabel: resent.inviteeEmail,
      details: 'Rotated invitation token and extended 72-hour expiry.',
    });

    return resent;
  }

  async revokeClubInvitation(
    clubId: string,
    invitationId: string,
    actor: {id: string; name: string},
  ): Promise<ClubInvitation> {
    const existing = (await this.adapter.listClubInvitations(clubId)).find(
      (i) => i.id === invitationId,
    );
    if (!existing) {
      throw new NotFoundError('Club invitation not found');
    }

    const revoked = await this.adapter.revokeClubInvitation(clubId, invitationId, actor.id);
    if (!revoked) {
      throw new NotFoundError('Club invitation not found');
    }

    await this.adapter.appendAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorContext: `Club Leadership · ${clubId}`,
      action: 'REVOKED_CLUB_INVITATION',
      targetType: 'invitation',
      targetId: invitationId,
      targetLabel: existing.inviteeEmail,
      details: 'Revoked pending club invitation.',
    });

    return revoked;
  }

  // --- Club Team & Permissions ---

  async getClubTeam(clubId: string): Promise<ClubMembership[]> {
    return this.adapter.getClubMemberships(clubId);
  }

  async upsertClubMember(
    clubId: string,
    actor: {id: string; name: string; isSuperAdmin: boolean},
    input: {
      email?: string;
      userId?: string;
      role: ClubMembership['role'];
      title: string;
      permissions: CoreMemberPermission[];
    },
  ): Promise<ClubMembership> {
    if (isClubOfficerRole(input.role) && !actor.isSuperAdmin) {
      throw new ForbiddenError(
        'Only a Super Admin can assign Club President or Vice President roles',
      );
    }

    if (!actor.isSuperAdmin && input.permissions.includes('PUBLISH_INSTITUTION_ANNOUNCEMENTS')) {
      throw new ForbiddenError(
        'Only a Super Admin can grant institution-wide announcement publishing permission',
      );
    }

    const user = input.userId
      ? await this.adapter.getUserById(input.userId)
      : input.email
        ? await this.adapter.getUserByEmail(input.email)
        : null;
    if (!user) {
      throw new NotFoundError(
        input.email
          ? `No user found with institutional email ${input.email}`
          : 'Target user account not found',
      );
    }

    const membership = await this.adapter.upsertClubMembership({
      clubId,
      userId: user.id,
      role: input.role,
      title: input.title,
      permissions: input.permissions,
      assignedByUserId: actor.id,
      strictInsert: true,
    });
    await this.adapter.appendAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorContext: actor.isSuperAdmin
        ? 'Super Admin'
        : `Club Leadership · ${membership.clubName || clubId}`,
      action: 'UPSERT_CLUB_MEMBER',
      targetType: 'membership',
      targetId: membership.id,
      targetLabel: `${user.name} (${input.role})`,
      details: `Assigned ${input.title} with ${membership.permissions.length} permissions.`,
    });
    return membership;
  }

  async updateMemberPermissions(
    clubId: string,
    membershipId: string,
    actor: {id: string; name: string; isSuperAdmin: boolean},
    updates: {
      role?: ClubMembership['role'];
      title?: string;
      permissions?: CoreMemberPermission[];
    },
  ): Promise<ClubMembership> {
    const existingTeam = await this.adapter.getClubMemberships(clubId);
    const existing = existingTeam.find((m) => m.id === membershipId);
    if (!existing) throw new NotFoundError('Club membership not found');

    if (
      !actor.isSuperAdmin &&
      (isClubOfficerRole(existing.role) || (updates.role && isClubOfficerRole(updates.role)))
    ) {
      throw new ForbiddenError(
        'Only a Super Admin can assign, promote to, or modify President and Vice President memberships',
      );
    }

    if (
      !actor.isSuperAdmin &&
      updates.permissions?.includes('PUBLISH_INSTITUTION_ANNOUNCEMENTS')
    ) {
      throw new ForbiddenError(
        'Only a Super Admin can grant or revoke institution-wide announcement publishing permission',
      );
    }

    const updated = await this.adapter.updateMembershipPermissions(clubId, membershipId, updates);
    if (!updated) throw new NotFoundError('Club membership not found');
    await this.adapter.appendAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorContext: actor.isSuperAdmin ? 'Super Admin' : `Club Leadership · ${clubId}`,
      action: 'UPDATED_MEMBER_PERMISSIONS',
      targetType: 'membership',
      targetId: membershipId,
      targetLabel: updated.userName || membershipId,
      details: `Updated ${updated.role} (${updated.title}) with permissions [${updated.permissions.join(', ')}].`,
    });
    return updated;
  }

  async removeClubMember(
    clubId: string,
    membershipId: string,
    actor: {id: string; name: string; isSuperAdmin: boolean},
  ): Promise<void> {
    const existingTeam = await this.adapter.getClubMemberships(clubId);
    const existing = existingTeam.find((m) => m.id === membershipId);
    if (!existing) throw new NotFoundError('Club membership not found');

    if (!actor.isSuperAdmin && isClubOfficerRole(existing.role)) {
      throw new ForbiddenError(
        'Only a Super Admin can remove a Club President or Vice President',
      );
    }

    const removed = await this.adapter.removeClubMembership(clubId, membershipId);
    if (!removed) throw new NotFoundError('Club membership not found');
    await this.adapter.appendAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorContext: actor.isSuperAdmin ? 'Super Admin' : `Club Leadership · ${clubId}`,
      action: 'REMOVED_CLUB_MEMBER',
      targetType: 'membership',
      targetId: membershipId,
      targetLabel: existing.userName || membershipId,
      details: `Removed ${existing.role} (${existing.title}) from club leadership team.`,
    });
  }
}