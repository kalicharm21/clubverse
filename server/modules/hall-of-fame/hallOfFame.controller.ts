import type {NextFunction, Request, Response} from 'express';
import {sendSuccess} from '../../shared/responses/apiResponse.ts';
import type {HallOfFameService} from './hallOfFame.service.ts';

type HallOfFameServiceExt = HallOfFameService & {
  getStatus?: () => Promise<{
    selectionOpen: boolean;
    finalRankingsPublished: boolean;
    updatedAt?: string;
    updatedByName?: string | null;
  }>;
  toggleSelection?: (
    selectionOpen: boolean,
    actor?: {id: string; name: string},
  ) => Promise<{
    selectionOpen: boolean;
    finalRankingsPublished: boolean;
    updatedAt?: string;
    previousSelectionOpen?: boolean;
    updatedByName?: string | null;
  }>;
};

export class HallOfFameController {
  constructor(private readonly service: HallOfFameService) {}

  list = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rankings = await this.service.getRankings();
      sendSuccess(res, rankings);
    } catch (error) {
      next(error);
    }
  };

  status = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const svc = this.service as HallOfFameServiceExt;
      if (typeof svc.getStatus === 'function') {
        const result = await svc.getStatus();
        sendSuccess(res, result);
        return;
      }
      sendSuccess(res, {
        selectionOpen: true,
        finalRankingsPublished: false,
      });
    } catch (error) {
      next(error);
    }
  };

  toggleSelection = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const selectionOpen = Boolean(req.body?.selectionOpen);
      const authUser = req.auth?.user;
      const actor = authUser
        ? {
            id: authUser.id,
            name: authUser.name || authUser.email || 'Super Admin',
          }
        : undefined;

      const svc = this.service as HallOfFameServiceExt;
      if (typeof svc.toggleSelection === 'function') {
        const result = await svc.toggleSelection(selectionOpen, actor);
        sendSuccess(res, result);
        return;
      }

      sendSuccess(res, {
        selectionOpen,
        finalRankingsPublished: !selectionOpen,
        updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      next(error);
    }
  };
}