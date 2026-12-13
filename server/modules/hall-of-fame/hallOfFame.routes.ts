import {Router} from 'express';
import type {DataAdapter} from '../../adapters/DataAdapter.ts';
import {requireSuperAdmin} from '../../middleware/authorization.ts';
import {HallOfFameController} from './hallOfFame.controller.ts';
import {HallOfFameService} from './hallOfFame.service.ts';

export function createHallOfFameRoutes(adapter: DataAdapter): Router {
  const router = Router();
  const service = new HallOfFameService(adapter);
  const controller = new HallOfFameController(service);

  router.get('/hall-of-fame', controller.list);
  router.get('/hall-of-fame/status', controller.status);
  router.patch(
    '/admin/hall-of-fame/toggle',
    requireSuperAdmin,
    controller.toggleSelection,
  );

  return router;
}