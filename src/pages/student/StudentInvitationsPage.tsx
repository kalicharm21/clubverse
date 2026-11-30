import React, {useState} from 'react';
import {flushSync} from 'react-dom';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  MailOpen,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {useNavigate} from 'react-router-dom';
import {
  CLUB_ROLE_LABELS,
  PERMISSION_LABELS,
  isClubOfficerRole,
  type CoreMemberPermission,
} from '../../../shared/constants/permissions.ts';
import type {ClubInvitation} from '../../../shared/types/domain.ts';
import {apiClient} from '../../adapters/ApiDataAdapter.ts';
import {Button} from '../../components/ui/Button.tsx';
import {EmptyState, LoadingSkeleton, StatusLabel} from '../../components/ui/Feedback.tsx';
import {Card} from '../../components/ui/FormControls.tsx';
import {useAuth} from '../../context/AuthContext.tsx';
import {useToast} from '../../context/ToastContext.tsx';

export const StudentInvitationsPage: React.FC = () => {
  const {user, refreshSession, switchContext} = useAuth();
  const {toast, confirm} = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [activeActionId, setActiveActionId] = useState<string | null>(null);

  const {data: invitations = [], isLoading} = useQuery<ClubInvitation[]>({
    queryKey: ['my-invitations', user?.id, user?.email],
    queryFn: () => apiClient.listMyInvitations(),
    enabled: Boolean(user),
  });

  const acceptMutation = useMutation({
    mutationFn: (invitationId: string) => {
      setActiveActionId(invitationId);
      return apiClient.acceptMyInvitation(invitationId);
    },
    onSuccess: async (result) => {
      await Promise.all([
        refreshSession(),
        queryClient.invalidateQueries({queryKey: ['my-invitations']}),
        queryClient.invalidateQueries({queryKey: ['notifications']}),
        queryClient.invalidateQueries({queryKey: ['clubs']}),
      ]);

      const {membership} = result as {
        membership: {
          clubId: string;
          clubName?: string;
          role: keyof typeof CLUB_ROLE_LABELS;
        };
      };

      toast.success(
        `Joined ${membership.clubName || 'club'} as ${CLUB_ROLE_LABELS[membership.role] || membership.role}`,
        'Your club workspace access is now active in the context switcher.',
      );

      if (membership.clubId) {
        if (isClubOfficerRole(membership.role)) {
          flushSync(() => {
            switchContext('club_admin', membership.clubId);
          });
          navigate('/app/club-admin/dashboard');
        } else {
          flushSync(() => {
            switchContext('core_member', membership.clubId);
          });
          navigate('/app/core/dashboard');
        }
      } else {
        navigate('/app/student/overview');
      }
    },
    onError: (err) => {
      toast.error(
        'Unable to accept invitation',
        err instanceof Error ? err.message : undefined,
      );
    },
    onSettled: () => {
      setActiveActionId(null);
    },
  });

  const declineMutation = useMutation({
    mutationFn: (invitationId: string) => {
      setActiveActionId(invitationId);
      return apiClient.declineMyInvitation(invitationId);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({queryKey: ['my-invitations']}),
        queryClient.invalidateQueries({queryKey: ['notifications']}),
      ]);
      toast.info('Invitation declined');
    },
    onError: (err) => {
      toast.error('Unable to decline invitation', err instanceof Error ? err.message : undefined);
    },
    onSettled: () => {
      setActiveActionId(null);
    },
  });

  const handleDecline = async (invitationId: string, clubName: string) => {
    const ok = await confirm({
      title: `Decline invitation from ${clubName}?`,
      description:
        'You will not be added to this club team unless an administrator invites you again.',
      confirmLabel: 'Decline Invitation',
      destructive: true,
    });
    if (ok) {
      declineMutation.mutate(invitationId);
    }
  };

  const pendingInvitations = invitations.filter((i: ClubInvitation) => i.status === 'pending');
  const pastInvitations = invitations.filter((i: ClubInvitation) => i.status !== 'pending');
  const isBusy = acceptMutation.isPending || declineMutation.isPending;

  return (
    <div className="space-y-6">
      <div>
        <div className="inline-flex items-center gap-2 rounded-full bg-violet-50 px-3 py-1 text-xs font-medium text-violet-800">
          <MailOpen className="h-3.5 w-3.5" />
          Club Role &amp; Leadership Invitations
        </div>
        <h1 className="mt-2 font-display text-2xl font-bold text-slate-900">
          My Club Invitations
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Review role invitations sent to{' '}
          <span className="font-mono text-slate-800">{user?.email}</span>. Accepting an
          invitation immediately unlocks your Club Officer or Core Member workspace.
        </p>
      </div>

      {isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : invitations.length === 0 ? (
        <EmptyState
          title="No club invitations yet"
          description="When a Super Admin or Club President invites you to join a club team, the invitation will appear right here."
          icon={undefined}
        />
      ) : (
        <div className="space-y-6">
          <section className="space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Pending Invitations ({pendingInvitations.length})
            </h2>

            {pendingInvitations.length === 0 ? (
              <Card className="p-5 text-xs text-slate-500">
                You have no pending invitations awaiting action.
              </Card>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {pendingInvitations.map((inv: ClubInvitation) => {
                  const isOfficer = isClubOfficerRole(inv.intendedRole);
                  const isThisRowBusy = activeActionId === inv.id;

                  return (
                    <Card
                      key={inv.id}
                      className="flex flex-col justify-between border-violet-200 p-5"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-700">
                              <Building2 className="h-4 w-4" />
                            </div>
                            <div>
                              <h3 className="font-display text-base font-bold text-slate-900">
                                {inv.clubName || 'Campus Club'}
                              </h3>
                              <p className="text-xs text-slate-500">
                                {CLUB_ROLE_LABELS[inv.intendedRole]} · {inv.title}
                              </p>
                            </div>
                          </div>
                          <StatusLabel status={inv.status} />
                        </div>

                        <div className="mt-4 rounded-lg border border-slate-100 bg-slate-50/80 p-3 text-xs text-slate-600">
                          <div className="flex items-center gap-1.5 font-medium text-slate-800">
                            <ShieldCheck className="h-3.5 w-3.5 text-violet-700" />
                            {isOfficer
                              ? 'Full Club Officer Access (Events, Team, Forms, Attendance & Reports)'
                              : `Granted Permissions (${inv.permissions.length})`}
                          </div>
                          {!isOfficer && inv.permissions.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {inv.permissions.map((perm: CoreMemberPermission) => (
                                <span
                                  key={perm}
                                  className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700"
                                >
                                  {PERMISSION_LABELS[perm] || perm}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
                          <Clock className="h-3.5 w-3.5" />
                          Expires on {new Date(inv.expiresAt).toLocaleDateString()}
                        </p>
                      </div>

                      <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
                        <Button
                          size="sm"
                          disabled={isBusy && !isThisRowBusy}
                          loading={isThisRowBusy && acceptMutation.isPending}
                          onClick={() => acceptMutation.mutate(inv.id)}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Accept &amp; Activate Access
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isBusy && !isThisRowBusy}
                          loading={isThisRowBusy && declineMutation.isPending}
                          onClick={() => void handleDecline(inv.id, inv.clubName || 'this club')}
                        >
                          <XCircle className="h-3.5 w-3.5 text-red-600" />
                          Decline
                        </Button>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </section>

          {pastInvitations.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Invitation History ({pastInvitations.length})
              </h2>
              <Card className="divide-y divide-slate-100">
                {pastInvitations.map((inv: ClubInvitation) => (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">
                        {inv.clubName || 'Campus Club'} · {CLUB_ROLE_LABELS[inv.intendedRole]}
                      </p>
                      <p className="text-slate-500">
                        {inv.title} · Issued {new Date(inv.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <StatusLabel status={inv.status} />
                  </div>
                ))}
              </Card>
            </section>
          )}
        </div>
      )}
    </div>
  );
};