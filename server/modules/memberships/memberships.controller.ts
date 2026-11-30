import type {NextFunction, Request, Response} from 'express';
import {sendSuccess} from '../../shared/responses/apiResponse.ts';
import type {MembershipsService} from './memberships.service.ts';

export class MembershipsController {
  constructor(private readonly service: MembershipsService) {}

  getMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.service.getMyMembershipsAndFollows(req.auth!.user.id);
      sendSuccess(res, data);
    } catch (error) {
      next(error);
    }
  };

  follow = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const follow = await this.service.followClub(
        {id: req.auth!.user.id, name: req.auth!.user.name},
        req.params.clubId,
      );
      sendSuccess(res, follow, 201);
    } catch (error) {
      next(error);
    }
  };

  unfollow = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await this.service.unfollowClub(
        {id: req.auth!.user.id, name: req.auth!.user.name},
        req.params.clubId,
      );
      sendSuccess(res, {unfollowed: true});
    } catch (error) {
      next(error);
    }
  };

  // --- Student Invitation Centre ---

  listMyInvitations = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const invitations = await this.service.listMyInvitations({
        id: req.auth!.user.id,
        email: req.auth!.user.email,
      });
      sendSuccess(res, invitations);
    } catch (error) {
      next(error);
    }
  };

  getMyPendingInvitationCount = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const count = await this.service.getMyPendingInvitationCount({
        id: req.auth!.user.id,
        email: req.auth!.user.email,
      });
      sendSuccess(res, {pendingCount: count});
    } catch (error) {
      next(error);
    }
  };

  previewInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      const preview = await this.service.previewInvitation(token);
      sendSuccess(res, preview);
    } catch (error) {
      next(error);
    }
  };

  acceptTokenizedInvitation = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.service.acceptTokenizedInvitation(
        {
          id: req.auth!.user.id,
          email: req.auth!.user.email,
          name: req.auth!.user.name,
          department: req.auth!.user.department,
          yearOfStudy: req.auth!.user.yearOfStudy,
          emailVerified: req.auth!.user.emailVerified,
          isSuperAdmin: req.auth!.user.isSuperAdmin,
        },
        req.body,
      );
      sendSuccess(res, result);
    } catch (error) {
      next(error);
    }
  };

  acceptMyInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.acceptMyInvitation(
        {
          id: req.auth!.user.id,
          email: req.auth!.user.email,
          name: req.auth!.user.name,
          department: req.auth!.user.department,
          yearOfStudy: req.auth!.user.yearOfStudy,
          emailVerified: req.auth!.user.emailVerified,
          isSuperAdmin: req.auth!.user.isSuperAdmin,
        },
        req.params.invitationId,
      );
      sendSuccess(res, result);
    } catch (error) {
      next(error);
    }
  };

  declineMyInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const declined = await this.service.declineMyInvitation(
        {
          id: req.auth!.user.id,
          email: req.auth!.user.email,
          name: req.auth!.user.name,
        },
        req.params.invitationId,
      );
      sendSuccess(res, declined);
    } catch (error) {
      next(error);
    }
  };

  // --- Club Officer & Super Admin Invitation Management ---

  listClubInvitations = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const invitations = await this.service.listClubInvitations(req.params.clubId);
      sendSuccess(res, invitations);
    } catch (error) {
      next(error);
    }
  };

  createClubInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const created = await this.service.createClubInvitation(
        req.params.clubId,
        {
          id: req.auth!.user.id,
          name: req.auth!.user.name,
          isSuperAdmin: req.auth!.user.isSuperAdmin,
          memberships: req.auth!.memberships,
        },
        req.body,
      );
      sendSuccess(res, created, 201);
    } catch (error) {
      next(error);
    }
  };

  resendClubInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const resent = await this.service.resendClubInvitation(
        req.params.clubId,
        req.params.invitationId,
        {
          id: req.auth!.user.id,
          name: req.auth!.user.name,
        },
      );
      sendSuccess(res, resent);
    } catch (error) {
      next(error);
    }
  };

  revokeClubInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const revoked = await this.service.revokeClubInvitation(
        req.params.clubId,
        req.params.invitationId,
        {
          id: req.auth!.user.id,
          name: req.auth!.user.name,
        },
      );
      sendSuccess(res, revoked);
    } catch (error) {
      next(error);
    }
  };

  // --- Club Team & Permissions ---

  listTeam = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const team = await this.service.getClubTeam(req.params.clubId);
      sendSuccess(res, team);
    } catch (error) {
      next(error);
    }
  };

  upsertMember = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const member = await this.service.upsertClubMember(
        req.params.clubId,
        {
          id: req.auth!.user.id,
          name: req.auth!.user.name,
          isSuperAdmin: req.auth!.user.isSuperAdmin,
        },
        req.body,
      );
      sendSuccess(res, member, 201);
    } catch (error) {
      next(error);
    }
  };

  updatePermissions = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const updated = await this.service.updateMemberPermissions(
        req.params.clubId,
        req.params.membershipId,
        {
          id: req.auth!.user.id,
          name: req.auth!.user.name,
          isSuperAdmin: req.auth!.user.isSuperAdmin,
        },
        req.body,
      );
      sendSuccess(res, updated);
    } catch (error) {
      next(error);
    }
  };

  removeMember = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await this.service.removeClubMember(req.params.clubId, req.params.membershipId, {
        id: req.auth!.user.id,
        name: req.auth!.user.name,
        isSuperAdmin: req.auth!.user.isSuperAdmin,
      });
      sendSuccess(res, {removed: true});
    } catch (error) {
      next(error);
    }
  };
}