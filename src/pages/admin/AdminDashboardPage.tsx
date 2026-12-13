import React, {useState} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  ArrowRight,
  Building2,
  DollarSign,
  Lock,
  ShieldCheck,
  Unlock,
  Users,
} from 'lucide-react';
import {Link} from 'react-router-dom';
import {apiClient} from '../../adapters/ApiDataAdapter.ts';
import {Button} from '../../components/ui/Button.tsx';
import {Card} from '../../components/ui/FormControls.tsx';
import {LoadingSkeleton, Modal} from '../../components/ui/Feedback.tsx';
import {useToast} from '../../context/ToastContext.tsx';

export const AdminDashboardPage: React.FC = () => {
  const {toast} = useToast();
  const queryClient = useQueryClient();
  const [pendingNextOpenState, setPendingNextOpenState] = useState<boolean | null>(null);

  const {data: stats, isLoading} = useQuery({
    queryKey: ['admin-dashboard'],
    queryFn: () => apiClient.getAdminDashboard(),
  });

  const {data: hofStatus, isLoading: hofLoading} = useQuery({
    queryKey: ['hall-of-fame-status'],
    queryFn: () => apiClient.getHallOfFameStatus(),
  });

  const toggleHofMutation = useMutation({
    mutationFn: (nextSelectionOpen: boolean) =>
      apiClient.toggleHallOfFameSelection(nextSelectionOpen),
    onSuccess: async (updatedStatus) => {
      setPendingNextOpenState(null);
      await Promise.all([
        queryClient.invalidateQueries({queryKey: ['hall-of-fame-status']}),
        queryClient.invalidateQueries({queryKey: ['hall-of-fame']}),
        queryClient.invalidateQueries({queryKey: ['admin-dashboard']}),
      ]);
      toast.success(
        updatedStatus.selectionOpen
          ? 'Hall of Fame Club Selection Opened'
          : 'Hall of Fame Club Selection Closed',
        updatedStatus.selectionOpen
          ? 'Students can now follow or unfollow clubs within the existing two-club limit.'
          : 'Club selection is now closed and current rankings are locked for students.',
      );
    },
    onError: (err) => {
      setPendingNextOpenState(null);
      const message =
        err instanceof Error ? err.message : 'Unable to update Hall of Fame selection status.';
      toast.error('Update failed', message);
    },
  });

  if (isLoading || !stats) return <LoadingSkeleton rows={4} />;

  const isSelectionOpen = hofStatus?.selectionOpen ?? true;

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium text-violet-700">Office of Student Affairs</p>
          <h1 className="mt-1 font-display text-2xl font-bold text-slate-900">
            Institution Administration Overview
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Campus-wide club governance, student participation, financial ledgers, and audit logs.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <Link
            to="/app/admin/clubs"
            className="inline-flex items-center gap-2 rounded-lg bg-violet-700 px-4 py-2 text-xs font-medium text-white hover:bg-violet-800 whitespace-nowrap"
          >
            <Building2 className="h-3.5 w-3.5" />
            Manage Clubs
          </Link>
          <Link
            to="/app/admin/audit-logs"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Audit Logs
          </Link>
        </div>
      </div>

      {/* Institution KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-5">
          <p className="text-xs font-medium text-slate-500">Registered Students</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {stats.totalStudents}
          </p>
          <p className="mt-1 text-xs text-slate-500">Verified campus accounts</p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium text-slate-500">Clubs (Active / Total)</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {stats.activeClubs} / {stats.totalClubs}
          </p>
          <p className="mt-1 text-xs text-slate-500">Includes pending charter reviews</p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium text-slate-500">Events (Upcoming / Total)</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {stats.upcomingEvents} / {stats.totalEvents}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {stats.completedEvents} completed · {stats.totalRegistrations} registrations
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium text-slate-500">Institutional Net Balance</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            INR {stats.netBalance.toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2})}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            INR {stats.totalCollections.toLocaleString('en-IN')} in · INR{' '}
            {stats.totalExpenses.toLocaleString('en-IN')} out
          </p>
        </Card>
      </div>

      {/* Hall of Fame Club Selection Control */}
      <Card className="p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Hall of Fame Club Selection
              </h2>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  isSelectionOpen
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                }`}
              >
                {isSelectionOpen ? (
                  <>
                    <Unlock className="h-3 w-3" />
                    Open
                  </>
                ) : (
                  <>
                    <Lock className="h-3 w-3" />
                    Closed
                  </>
                )}
              </span>
            </div>
            <p className="text-xs text-slate-600 max-w-2xl">
              Closing club selection prevents students from following new clubs, unfollowing clubs,
              or changing existing selections while preserving existing followers and Hall of Fame
              rankings. Rankings remain visible to students.
            </p>
            <p className="font-mono text-[11px] text-slate-500">
              Last updated:{' '}
              {hofLoading
                ? 'Loading status...'
                : hofStatus?.updatedAt
                  ? new Date(hofStatus.updatedAt).toLocaleString()
                  : 'Default institutional setting'}
            </p>
          </div>

          <div className="shrink-0">
            <Button
              type="button"
              variant={isSelectionOpen ? 'outline' : 'primary'}
              loading={hofLoading || toggleHofMutation.isPending}
              onClick={() => setPendingNextOpenState(!isSelectionOpen)}
            >
              {isSelectionOpen ? 'Close Club Selection' : 'Reopen Club Selection'}
            </Button>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-5">
          <p className="text-xs font-medium text-slate-500">Verified Check-Ins</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-emerald-700 tabular-nums">
            {stats.totalAttendance}
          </p>
          <p className="mt-1 text-xs text-slate-500">Across all institutional events</p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium text-slate-500">Completed Events Missing Reports</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-amber-700 tabular-nums">
            {stats.pendingReportsCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Awaiting club report submission</p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium text-slate-500">Reports Awaiting Admin Review</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-violet-700 tabular-nums">
            {stats.awaitingApprovalReportsCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Submitted or under review</p>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="p-6 lg:col-span-8">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Recent Administrative &amp; Operational Actions
            </h2>
            <Link
              to="/app/admin/audit-logs"
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
            >
              Full audit log
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="mt-4 divide-y divide-slate-100">
            {stats.recentAuditLogs.map((log) => (
              <div key={log.id} className="flex items-start justify-between gap-4 py-3.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900">
                    {log.action.replace(/_/g, ' ')} · {log.targetLabel}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {log.actorName} ({log.actorContext}) — {log.details}
                  </p>
                </div>
                <span className="font-mono text-xs text-slate-400 whitespace-nowrap tabular-nums">
                  {new Date(log.createdAt).toLocaleDateString()}
                </span>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-6 lg:col-span-4 bg-slate-50/70">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Oversight Consoles
          </h2>
          <div className="mt-4 space-y-2.5">
            <Link
              to="/app/admin/users"
              className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              <span className="inline-flex items-center gap-2">
                <Users className="h-4 w-4 text-violet-700" />
                User Directory &amp; Status
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
            </Link>
            <Link
              to="/app/admin/finance"
              className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              <span className="inline-flex items-center gap-2">
                <DollarSign className="h-4 w-4 text-blue-600" />
                Collections &amp; Expenses
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
            </Link>
            <Link
              to="/app/admin/reports"
              className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              <span className="inline-flex items-center gap-2">
                <Building2 className="h-4 w-4 text-slate-700" />
                Event Completion Reports
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
            </Link>
          </div>
        </Card>
      </div>

      <Modal
        open={pendingNextOpenState !== null}
        onClose={() => {
          if (!toggleHofMutation.isPending) setPendingNextOpenState(null);
        }}
        title={
          pendingNextOpenState === false
            ? 'Close Hall of Fame Club Selection?'
            : 'Reopen Hall of Fame Club Selection?'
        }
        subtitle="Hall of Fame Club Selection"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            {pendingNextOpenState === false
              ? 'Students will no longer be able to follow, unfollow, or change their selected clubs while selection is closed. Existing selections and rankings remain intact.'
              : 'Students will be able to follow or unfollow clubs again, subject to the existing two-club limit.'}
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={toggleHofMutation.isPending}
              onClick={() => setPendingNextOpenState(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              loading={toggleHofMutation.isPending}
              onClick={() => {
                if (pendingNextOpenState !== null) {
                  toggleHofMutation.mutate(pendingNextOpenState);
                }
              }}
            >
              {pendingNextOpenState === false ? 'Confirm & Close' : 'Confirm & Reopen'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};