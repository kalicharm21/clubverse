import {Router, type NextFunction, type Request, type Response} from 'express';
import {submitRegistrationSchema} from '../../../shared/schemas/validation.ts';
import type {DataAdapter} from '../../adapters/DataAdapter.ts';
import {requireAuth, requireEventPermission} from '../../middleware/authorization.ts';
import {validateBody} from '../../middleware/validation.ts';
import {BusinessRuleError, NotFoundError} from '../../shared/errors/AppError.ts';
import {sendSuccess} from '../../shared/responses/apiResponse.ts';
import {RegistrationsController} from './registrations.controller.ts';
import {RegistrationsService} from './registrations.service.ts';

const wrapAsync =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };

export function createRegistrationsRoutes(adapter: DataAdapter): Router {
  const router = Router();
  const service = new RegistrationsService(adapter);
  const controller = new RegistrationsController(service);

  router.post(
    '/events/:eventId/registrations/attachments',
    requireAuth,
    wrapAsync(async (req, res) => {
      const {eventId} = req.params;
      const event = await adapter.getEventById(eventId);
      if (!event) {
        throw new NotFoundError('Event not found');
      }
      if (event.status === 'cancelled' || event.status === 'completed') {
        throw new BusinessRuleError(
          'REGISTRATION_UNAVAILABLE',
          'Attachments cannot be uploaded for a completed or cancelled event.',
        );
      }

      const serviceWithUpload = service as RegistrationsService & {
        uploadRegistrationAttachment?: (input: {
          eventId: string;
          userId: string;
          body: unknown;
          rawBody: unknown;
        }) => Promise<unknown>;
      };

      if (typeof serviceWithUpload.uploadRegistrationAttachment === 'function') {
        const result = await serviceWithUpload.uploadRegistrationAttachment({
          eventId,
          userId: req.auth!.user.id,
          body: req.body,
          rawBody: req,
        });
        return sendSuccess(res, result, 201);
      }

      throw new BusinessRuleError(
        'ATTACHMENT_STORAGE_NOT_CONFIGURED',
        'Attachment storage is not configured on the server yet.',
      );
    }),
  );

  router.post(
    '/events/:eventId/registrations',
    requireAuth,
    validateBody(submitRegistrationSchema),
    controller.create,
  );
  router.get(
    '/events/:eventId/registrations',
    requireEventPermission(adapter, 'VIEW_REGISTRATIONS', 'eventId'),
    controller.listForEvent,
  );
  router.get(
    '/events/:eventId/registrations/export',
    requireEventPermission(adapter, 'VIEW_REGISTRATIONS', 'eventId'),
    controller.exportCsv,
  );
  router.delete(
    '/events/:eventId/registrations/me',
    requireAuth,
    controller.cancelMine,
  );
  router.get('/registrations/me', requireAuth, controller.listMine);
  router.get('/users/me/registrations', requireAuth, controller.listMine);
  router.get('/registrations/:registrationId', requireAuth, controller.getById);

  return router;
}