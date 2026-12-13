import React, {useEffect, useMemo, useState} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  Building2,
  Calendar,
  Clock,
  Eye,
  Megaphone,
  Pin,
  Send,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AnnouncementAudienceType,
  AnnouncementItem,
  AnnouncementPriority,
} from '../../../shared/types/domain.ts';
import {apiClient} from '../../adapters/ApiDataAdapter.ts';
import {Button} from '../../components/ui/Button.tsx';
import {EmptyState, LoadingSkeleton, StatusLabel} from '../../components/ui/Feedback.tsx';
import {Card} from '../../components/ui/FormControls.tsx';
import {useAuth} from '../../context/AuthContext.tsx';
import {useToast} from '../../context/ToastContext.tsx';

function formatCountdown(expiresAt?: string | null): string {
  if (!expiresAt) return 'Not published';
  const diff = new Date(expiresAt).getTime() - Date.now();
  if (diff <= 0) return 'Expired (24h elapsed)';
  const mins = Math.floor(diff / 60_000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${m}m remaining`;
}

export const AnnouncementsManagePage: React.FC = () => {
  const {user, activeContext, activeClubId, activeMembership} = useAuth();
  const {toast, confirm} = useToast();
  const queryClient = useQueryClient();

  const isSuperAdmin = Boolean(user?.isSuperAdmin && activeContext === 'super_admin');
  const isValidClubLeader = Boolean(
    activeMembership &&
      (!('status' in activeMembership) ||
        !(activeMembership as {status?: string}).status ||
        (activeMembership as {status?: string}).status === 'active') &&
      (activeMembership.role === 'president' || activeMembership.role === 'vice_president'),
  );
  const canManageAnnouncements = isSuperAdmin || isValidClubLeader;

  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audienceType, setAudienceType] = useState<AnnouncementAudienceType>('all_students');
  const [selectedEventId, setSelectedEventId] = useState('');
  const [priority, setPriority] = useState<AnnouncementPriority>('normal');
  const [isPinned, setIsPinned] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const {data: events = []} = useQuery({
    queryKey: ['managed-events-for-announcements', isSuperAdmin ? 'all' : activeClubId],
    queryFn: () =>
      apiClient.listEvents(isSuperAdmin ? {} : {clubId: activeClubId || undefined}),
    enabled: Boolean(user) && (isSuperAdmin || Boolean(activeClubId)),
  });

  const eligibleEvents = useMemo(
    () => events.filter((e) => e.status !== 'cancelled'),
    [events],
  );

  useEffect(() => {
    if (audienceType === 'event_registrants') {
      if (eligibleEvents.length === 0) {
        if (selectedEventId) setSelectedEventId('');
      } else if (!selectedEventId || !eligibleEvents.some((e) => e.id === selectedEventId)) {
        setSelectedEventId(eligibleEvents[0].id);
      }
    }
  }, [audienceType, selectedEventId, eligibleEvents]);

  const audiencePreviewQuery = useQuery({
    queryKey: [
      'announcement-audience-preview',
      audienceType,
      isSuperAdmin ? null : activeClubId,
      audienceType === 'event_registrants' ? selectedEventId : null,
    ],
    queryFn: () =>
      apiClient.previewAnnouncementAudience({
        audienceType,
        clubId: isSuperAdmin ? null : activeClubId,
        eventId: audienceType === 'event_registrants' ? selectedEventId : null,
      }),
    enabled:
      Boolean(user) &&
      canManageAnnouncements &&
      (audienceType === 'all_students' || Boolean(selectedEventId)),
    retry: false,
  });

  const managedQuery = useQuery({
    queryKey: ['managed-announcements', isSuperAdmin ? 'all' : activeClubId],
    queryFn: () =>
      apiClient.listManagedAnnouncements(
        isSuperAdmin ? {} : {clubId: activeClubId || undefined},
      ),
    enabled: Boolean(user) && (isSuperAdmin || Boolean(activeClubId)),
    retry: false,
  });

  const publishMutation = useMutation({
    mutationFn: () => {
      if (!canManageAnnouncements) {
        throw new Error(
          'Only Super Admins, Club Presidents, or Vice Presidents can publish announcements.',
        );
      }
      if (audienceType === 'event_registrants' && !selectedEventId) {
        throw new Error('Please select a target event before publishing.');
      }
      return apiClient.createAnnouncement({
        title: title.trim(),
        body: body.trim(),
        audienceType,
        clubId: isSuperAdmin ? null : activeClubId,
        eventId: audienceType === 'event_registrants' ? selectedEventId : null,
        priority,
        isPinned,
        publishNow: true,
      });
    },
    onSuccess: async (created) => {
      setTitle('');
      setBody('');
      setIsPinned(false);
      setShowPreview(false);
      await Promise.all([
        queryClient.invalidateQueries({queryKey: ['managed-announcements']}),
        queryClient.invalidateQueries({queryKey: ['student-announcements']}),
        queryClient.invalidateQueries({queryKey: ['notifications']}),
      ]);
      toast.success(
        'Announcement published',
        `Active for 24 hours until ${
          created.expiresAt ? new Date(created.expiresAt).toLocaleString() : 'tomorrow'
        }.`,
      );
    },
    onError: (err) => {
      toast.error(
        'Failed to publish announcement',
        err instanceof Error ? err.message : undefined,
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (announcementId: string) =>
      apiClient.deleteAnnouncement(announcementId, 'Deleted via announcement manager'),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({queryKey: ['managed-announcements']}),
        queryClient.invalidateQueries({queryKey: ['student-announcements']}),
        queryClient.invalidateQueries({queryKey: ['notifications']}),
      ]);
      toast.success('Announcement deleted and removed from student feeds');
    },
    onError: (err) => {
      toast.error('Unable to delete announcement', err instanceof Error ? err.message : undefined);
    },
  });

  const handleDelete = async (item: AnnouncementItem) => {
    const isGlobal = item.audienceType === 'all_students';
    const ok = await confirm({
      title: `Delete "${item.title}"?`,
      description: isGlobal
        ? 'This campus-wide announcement will immediately disappear from all students’ announcement feeds and pending push deliveries will be cancelled.'
        : 'Students registered for this event will immediately lose access to this announcement and pending notifications will be cancelled.',
      confirmLabel: 'Delete Announcement',
      destructive: true,
    });
    if (ok) {
      deleteMutation.mutate(item.id);
    }
  };

  const canSubmit =
    canManageAnnouncements &&
    title.trim().length >= 4 &&
    body.trim().length >= 10 &&
    (audienceType === 'all_students' || Boolean(selectedEventId));

  return (
    <div className="space-y-6">
      <div>
        <div className="inline-flex items-center gap-2 rounded-full bg-violet-50 px-3 py-1 text-xs font-medium text-violet-800">
          <Megaphone className="h-3.5 w-3.5" />
          {isSuperAdmin
            ? 'Institution-Wide & Event Announcements'
            : `${activeMembership?.clubName || 'Club'} Announcements`}
        </div>
        <h1 className="mt-2 font-display text-2xl font-bold text-slate-900">
          Publish &amp; Manage Announcements
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Every published announcement automatically expires and disappears from student feeds
          exactly <strong>24 hours</strong> after publication.
        </p>
      </div>

      {!canManageAnnouncements ? (
        <Card className="border-amber-200 bg-amber-50/60 p-5">
          <div className="flex items-start gap-3 text-sm text-amber-900">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">Restricted to Super Admin, Club President &amp; Vice President</p>
              <p className="mt-1 text-xs text-amber-800">
                Only a valid Club President, Vice President, or Super Admin can publish or delete
                campus-wide and event announcements.
              </p>
            </div>
          </div>
        </Card>
      ) : (
        <Card className="p-6">
          <h2 className="font-display text-base font-bold text-slate-900">New Announcement</h2>

          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Authorized Audience
              </label>
              <select
                value={audienceType}
                onChange={(e) => setAudienceType(e.target.value as AnnouncementAudienceType)}
                className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:bg-white"
              >
                <option value="all_students">All Students (Campus-Wide)</option>
                <option value="event_registrants">Event Registrants (Selected Event Only)</option>
              </select>
            </div>

            {audienceType === 'event_registrants' ? (
              <div>
                <label className="block text-xs font-semibold text-slate-700">Target Event</label>
                <select
                  value={selectedEventId}
                  onChange={(e) => setSelectedEventId(e.target.value)}
                  disabled={eligibleEvents.length === 0}
                  className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:bg-white disabled:opacity-60"
                >
                  <option value="">
                    {eligibleEvents.length === 0
                      ? 'Create a non-cancelled event first'
                      : 'Select an event...'}
                  </option>
                  {eligibleEvents.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.title} · {new Date(ev.startTime).toLocaleDateString()} ({ev.status})
                    </option>
                  ))}
                </select>
                {eligibleEvents.length === 0 && (
                  <p className="mt-1 text-[11px] text-amber-700">
                    No active or draft events found for this club yet. Create an event under Events
                    to send registrant announcements.
                  </p>
                )}
              </div>
            ) : (
              <div className="flex items-end">
                <div className="w-full rounded-lg border border-violet-100 bg-violet-50/70 px-3.5 py-2.5 text-xs text-violet-900">
                  <span className="font-semibold">Campus-Wide Broadcast:</span> Visible to all
                  active student accounts across CampusVerse for 24 hours.
                </div>
              </div>
            )}
          </div>

          {audiencePreviewQuery.data && (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-blue-100 bg-blue-50/70 px-3.5 py-2.5 text-xs font-medium text-blue-900">
              <Users className="h-4 w-4 shrink-0 text-blue-600" />
              <span>{audiencePreviewQuery.data.confirmationText}</span>
            </div>
          )}

          <div className="mt-4 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Announcement Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={140}
                placeholder="e.g. Gate Check-In & Hardware Kit Distribution Schedule"
                className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Message Body</label>
              <textarea
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                maxLength={4000}
                placeholder="Write clear instructions or updates for recipients..."
                className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Priority</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as AnnouncementPriority)}
                    className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800"
                  >
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>

                <label className="mt-4 inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={isPinned}
                    onChange={(e) => setIsPinned(e.target.checked)}
                    className="rounded border-slate-300 text-violet-700 focus:ring-violet-600"
                  />
                  <Pin className="h-3.5 w-3.5 text-slate-500" />
                  Pin to top of student feed
                </label>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!canSubmit}
                  onClick={() => setShowPreview((p) => !p)}
                >
                  <Eye className="h-3.5 w-3.5" />
                  {showPreview ? 'Hide Preview' : 'Preview'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  loading={publishMutation.isPending}
                  disabled={!canSubmit}
                  onClick={() => publishMutation.mutate()}
                >
                  <Send className="h-3.5 w-3.5" />
                  Publish Now (24h)
                </Button>
              </div>
            </div>

            {showPreview && canSubmit && (
              <div className="rounded-xl border border-violet-200 bg-violet-50/30 p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-violet-700">
                  Student Feed Preview · Auto-expires 24h after publishing
                </p>
                <h3 className="mt-1 font-display text-base font-bold text-slate-900">{title}</h3>
                <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{body}</p>
              </div>
            )}
          </div>
        </Card>
      )}

      {/* Published & Expired History */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Announcement History &amp; 24-Hour Lifecycle
        </h2>

        {managedQuery.isLoading ? (
          <LoadingSkeleton rows={3} />
        ) : (managedQuery.data ?? []).length === 0 ? (
          <EmptyState
            title="No announcements published yet"
            description="Announcements you publish will appear here with their 24-hour expiration timer."
            icon={undefined}
          />
        ) : (
          <div className="space-y-3">
            {(managedQuery.data ?? []).map((item) => (
              <Card key={item.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <StatusLabel status={item.status} />
                      <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                        {item.audienceType === 'all_students' ? (
                          <>
                            <Building2 className="h-3 w-3" />
                            All Students
                          </>
                        ) : (
                          <>
                            <Calendar className="h-3 w-3" />
                            Event Registrants
                            {item.eventTitle ? ` · ${item.eventTitle}` : ''}
                          </>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500 tabular-nums">
                        <Clock className="h-3 w-3" />
                        {formatCountdown(item.expiresAt)}
                      </span>
                    </div>

                    <h3 className="mt-2 font-display text-base font-bold text-slate-900">
                      {item.title}
                    </h3>
                    <p className="mt-1 text-sm text-slate-600">{item.bodySanitized}</p>

                    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span>Published by {item.publisherName}</span>
                      {item.publishedAt && (
                        <span className="font-mono">
                          · {new Date(item.publishedAt).toLocaleString()}
                        </span>
                      )}
                      {item.expiresAt && (
                        <span className="font-mono">
                          · Expires {new Date(item.expiresAt).toLocaleString()}
                        </span>
                      )}
                    </div>
                  </div>

                  {item.status !== 'deleted' && canManageAnnouncements && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={deleteMutation.isPending}
                      onClick={() => void handleDelete(item)}
                      className="text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </Button>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};