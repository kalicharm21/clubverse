import {Router} from 'express';
import {
  acceptInvitationSchema,
  createInvitationSchema,
  updateMemberPermissionsSchema,
  upsertClubMemberSchema,
} from '../../../shared/schemas/validation.ts';
import type {DataAdapter} from '../../adapters/DataAdapter.ts';
import {requireAuth, requireClubAdmin} from '../../middleware/authorization.ts';
import {validateBody} from '../../middleware/validation.ts';
import {MembershipsController} from './memberships.controller.ts';
import {MembershipsService} from './memberships.service.ts';

export function createMembershipsRoutes(adapter: DataAdapter): Router {
  const router = Router();
  const service = new MembershipsService(adapter);
  const controller = new MembershipsController(service);

  router.get('/memberships/me', requireAuth, controller.getMe);
  router.post('/clubs/:clubId/follow', requireAuth, controller.follow);
  router.delete('/clubs/:clubId/follow', requireAuth, controller.unfollow);

  // Student Invitation Centre (authenticated student inbox & actions)
  router.get('/invitations/me', requireAuth, controller.listMyInvitations);
  router.get('/invitations/me/pending-count', requireAuth, controller.getMyPendingInvitationCount);
  router.get('/invitations/preview', controller.previewInvitation);
  router.post(
    '/invitations/accept',
    requireAuth,
    validateBody(acceptInvitationSchema),
    controller.acceptTokenizedInvitation,
  );
  router.post(
    '/invitations/:invitationId/accept',
    requireAuth,
    controller.acceptMyInvitation,
  );
  router.post(
    '/invitations/:invitationId/decline',
    requireAuth,
    controller.declineMyInvitation,
  );

  // Club Officer & Super Admin invitation management
  router.get('/clubs/:clubId/invitations', requireClubAdmin('clubId'), controller.listClubInvitations);
  router.post(
    '/clubs/:clubId/invitations',
    requireClubAdmin('clubId'),
    validateBody(createInvitationSchema),
    controller.createClubInvitation,
  );
  router.post(
    '/clubs/:clubId/invitations/:invitationId/resend',
    requireClubAdmin('clubId'),
    controller.resendClubInvitation,
  );
  router.delete(
    '/clubs/:clubId/invitations/:invitationId',
    requireClubAdmin('clubId'),
    controller.revokeClubInvitation,
  );

  // Club Team & Permissions
  router.get('/clubs/:clubId/members', requireClubAdmin('clubId'), controller.listTeam);
  router.post(
    '/clubs/:clubId/members',
    requireClubAdmin('clubId'),
    validateBody(upsertClubMemberSchema),
    controller.upsertMember,
  );
  router.patch(
    '/clubs/:clubId/members/:membershipId',
    requireClubAdmin('clubId'),
    validateBody(updateMemberPermissionsSchema),
    controller.updatePermissions,
  );
  router.delete(
    '/clubs/:clubId/members/:membershipId',
    requireClubAdmin('clubId'),
    controller.removeMember,
  );

  return router;
}