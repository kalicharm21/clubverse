import type {HallOfFameEntry} from '../../../shared/types/domain.ts';
import type {DataAdapter} from '../../adapters/DataAdapter.ts';
import {AdminService, type HallOfFameAdminStatus} from '../admin/admin.service.ts';

export class HallOfFameService {
  private readonly adminService: AdminService;

  constructor(private readonly adapter: DataAdapter) {
    this.adminService = new AdminService(adapter);
  }

  async getRankings(): Promise<HallOfFameEntry[]> {
    return this.adapter.getHallOfFame();
  }

  async getStatus(): Promise<HallOfFameAdminStatus> {
    return this.adminService.getHallOfFameStatus();
  }

  async toggleSelection(
    selectionOpen: boolean,
    actor?: {id: string; name: string},
  ): Promise<HallOfFameAdminStatus> {
    return this.adminService.toggleHallOfFameSelection(selectionOpen, actor);
  }
}