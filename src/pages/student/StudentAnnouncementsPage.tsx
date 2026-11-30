import React, {useEffect, useMemo, useState} from 'react';
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  AlertCircle,
  Bell,
  Building2,
  Calendar,
  CheckCheck,
  Clock,
  Filter,
  Megaphone,
  Pin,
  RefreshCw,
  X,
} from 'lucide-react';
import {useSearchParams} from 'react-router-dom';
import type {AnnouncementItem, EventItem} from '../../../shared/types/domain.ts';
import {apiClient} from '../../adapters/ApiDataAdapter.ts';
import {Button} from '../../components/ui/Button.tsx';
import {EmptyState, LoadingSkeleton} from '../../components/ui/Feedback.tsx';
import {Card} from '../../components/ui/FormControls.tsx';
import {useAuth} from '../../context/AuthContext.tsx';
import {useToast} from '../../context/ToastContext.tsx';

type FeedFilter = 'all' | 'unread' | 'all_students' | 'event_registrants';

function formatTimeRemaining(expiresAt?: string | null): string {
  if (!expiresAt) return '24h window';
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return 'Expired';
  const totalMins = Math.floor(diffMs / 60_000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours >= 1) return `${hours}h ${mins}m left`;
  return `${Math.max(1, mins)}m left`;
}

export const StudentAnnouncementsPage: React.FC = () => {
  const {user} = useAuth();
  const {toast} = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const [filter, setFilter] = useState<FeedFilter>('all');
  const [selectedEventId, setSelectedEventId] = useState<string>('');
  const [activeAnnouncementId, setActiveAnnouncementId] = useState<string | null>(
    searchParams.get('id'),
  );

  useEffect(() => {
    const paramId = searchParams.get('id');
    if (paramId && paramId !== activeAnnouncementId) {
      setActiveAnnouncementId(paramId);
    }
  }, [searchParams, activeAnnouncementId]);

  const {data: myRegistrations = []} = useQuery({
    queryKey: ['my-registrations', user?.id],
    queryFn: () => apiClient.listMyRegistrations(),
    enabled: Boolean(user),
  });

  const registeredEvents = useMemo(() => {
    const map = new Map<string, {id: string; title: string}>();
    for (const reg of myRegistrations) {
      if ((reg.status === 'confirmed' || reg.status === 'attended') && reg.eventId) {
        map.set(reg.eventId, {
          id: reg.eventId,
          title: reg.eventTitle || 'Registered Event',
        });
      }
    }
    return Array.from(map.values());
  }, [myRegistrations]);

  const feedQuery = useInfiniteQuery({
    queryKey: ['student-announcements', user?.id, filter, selectedEventId],
    queryFn: ({pageParam}) =>
      apiClient.listStudentAnnouncementsFeed({
        filter,
        eventId: selectedEventId || undefined,
        cursor: typeof pageParam === 'string' ? pageParam : undefined,
        limit: 15,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: Boolean(user),
  });

  const announcements = useMemo(
    () => feedQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [feedQuery.data],
  );

  const unreadCount = feedQuery.data?.pages[0]?.unreadCount ?? 0;

  const detailQuery = useQuery({
    queryKey: ['student-announcement-detail', activeAnnouncementId],
    queryFn: () => apiClient.getStudentAnnouncementDetail(activeAnnouncementId!),
    enabled: Boolean(activeAnnouncementId),
    retry: false,
  });

  const markReadMutation = useMutation({
    mutationFn: (announcementId: string) => apiClient.markAnnouncementRead(announcementId),
    onSuccess: () => {
      void queryClient.invalidateQueries({queryKey: ['student-announcements']});
      void queryClient.invalidateQueries({queryKey: ['student-announcement-detail']});
    },
  });

  const openAnnouncement = (item: AnnouncementItem) => {
    setActiveAnnouncementId(item.id);
    setSearchParams({id: item.id});
    if (!item.isRead) {
      markReadMutation.mutate(item.id);
    }
  };

  const closeDetail = () => {
    setActiveAnnouncementId(null);
    setSearchParams({});
  };

  useEffect(() => {
    if (detailQuery.data && !detailQuery.data.isRead && activeAnnouncementId) {
      markReadMutation.mutate(activeAnnouncementId);
    }
  }, [detailQuery.data, activeAnnouncementId]);

  const filterTabs: Array<{id: FeedFilter; label: string; count?: number}> = [
    {id: 'all', label: 'All'},
    {id: 'unread', label: 'Unread', count: unreadCount},
    {id: 'all_students', label: 'Institution-Wide'},
    {id: 'event_registrants', label: 'Event-Specific'},
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full bg-violet-50 px-3 py-1 text-xs font-medium text-violet-800">
            <Megaphone className="h-3.5 w-3.5" />
            Campus &amp; Event Broadcasts · Auto-expires in 24h
          </div>
          <h1 className="mt-2 font-display text-2xl font-bold text-slate-900">
            Announcements
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Official campus notices and updates for events you are registered to attend.
          </p>
        </div>

        <Button
          size="sm"
          variant="outline"
          onClick={() => void feedQuery.refetch()}
          disabled={feedQuery.isFetching}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${feedQuery.isFetching ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {filterTabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-violet-700 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && tab.count > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-violet-100 text-violet-800'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {registeredEvents.length > 0 && (
          <div className="flex items-center gap-2">
            <Filter className="h-3.5 w-3.5 text-slate-400" />
            <select
              aria-label="Filter by registered event"
              value={selectedEventId}
              onChange={(e) => {
                setSelectedEventId(e.target.value);
                if (e.target.value && filter === 'all_students') {
                  setFilter('event_registrants');
                }
              }}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:bg-white"
            >
              <option value="">All Registered Events</option>
              {registeredEvents.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.title}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Feed Content */}
      {feedQuery.isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : feedQuery.isError ? (
        <Card className="p-6 text-center">
          <AlertCircle className="mx-auto h-6 w-6 text-red-600" />
          <p className="mt-2 text-sm font-semibold text-slate-900">
            Could not load announcements
          </p>
          <p className="mt-1 text-xs text-slate-600">
            {feedQuery.error instanceof Error
              ? feedQuery.error.message
              : 'Please check your connection and try again.'}
          </p>
          <Button size="sm" className="mt-4" onClick={() => void feedQuery.refetch()}>
            Retry
          </Button>
        </Card>
      ) : announcements.length === 0 ? (
        <EmptyState
                          title="No active announcements"
                          description={filter === 'unread'
                              ? 'You have read all active announcements.'
                              : 'New institution-wide notices and updates for your registered events will appear here.'} icon={undefined}        />
      ) : (
        <div className="space-y-3">
          {announcements.map((item) => {
            const isEventScoped = item.audienceType === 'event_registrants';
            return (
              <div
                key={item.id}
                role="button"
                tabIndex={0}
                onClick={() => openAnnouncement(item)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openAnnouncement(item);
                  }
                }}
              >
                <Card
                  className={`cursor-pointer p-5 transition-colors hover:border-violet-300 ${
                    item.isRead ? 'bg-white' : 'border-violet-200 bg-violet-50/25'
                  }`}
                >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {!item.isRead && (
                        <span className="h-2 w-2 rounded-full bg-violet-700" aria-label="Unread" />
                      )}
                      {item.isPinned && (
                        <span className="inline-flex items-center gap-1 font-medium text-violet-700">
                          <Pin className="h-3 w-3" />
                          Pinned
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                          isEventScoped
                            ? 'bg-blue-50 text-blue-700'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {isEventScoped ? (
                          <>
                            <Calendar className="h-3 w-3" />
                            Event-Specific
                          </>
                        ) : (
                          <>
                            <Building2 className="h-3 w-3" />
                            Institution-Wide
                          </>
                        )}
                      </span>
                      {item.priority !== 'normal' && (
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase ${
                            item.priority === 'urgent'
                              ? 'bg-red-50 text-red-700'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {item.priority}
                        </span>
                      )}
                      {item.eventTitle && (
                        <span className="truncate font-medium text-slate-600">
                          · {item.eventTitle}
                        </span>
                      )}
                    </div>

                    <h2 className="mt-2 font-display text-base font-bold text-slate-900">
                      {item.title}
                    </h2>
                    <p className="mt-1 line-clamp-2 text-sm text-slate-600">
                      {item.bodyPreview || item.bodySanitized}
                    </p>

                    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">{item.publisherName}</span>
                      <span>· {item.publisherRole}</span>
                      {item.publishedAt && (
                        <span className="font-mono">
                          · {new Date(item.publishedAt).toLocaleString()}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-2">
                    <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-600 tabular-nums">
                      <Clock className="h-3 w-3 text-slate-400" />
                      {formatTimeRemaining(item.expiresAt)}
                    </span>
                    {item.isRead && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                        <CheckCheck className="h-3.5 w-3.5" />
                        Read
                      </span>
                    )}
                  </div>
                </div>
                </Card>
              </div>
            );
          })}

          {feedQuery.hasNextPage && (
            <div className="pt-2 text-center">
              <Button
                size="sm"
                variant="outline"
                loading={feedQuery.isFetchingNextPage}
                onClick={() => void feedQuery.fetchNextPage()}
              >
                Load Older Announcements
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Detail Modal */}
      {activeAnnouncementId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="announcement-detail-title"
        >
          <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-700">
                  <Bell className="h-3.5 w-3.5" />
                  Official Announcement
                </span>
                <h2
                  id="announcement-detail-title"
                  className="mt-1 font-display text-xl font-bold text-slate-900"
                >
                  {detailQuery.data?.title || 'Loading announcement...'}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeDetail}
                aria-label="Close announcement"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {detailQuery.isLoading ? (
              <div className="py-6">
                <LoadingSkeleton rows={3} />
              </div>
            ) : detailQuery.isError || !detailQuery.data ? (
              <div className="py-8 text-center">
                <AlertCircle className="mx-auto h-7 w-7 text-amber-600" />
                <p className="mt-2 text-sm font-semibold text-slate-900">
                  This announcement is no longer available.
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  It may have expired after its 24-hour window, been removed by the organizer, or you
                  may not be registered for the target event.
                </p>
                <Button size="sm" className="mt-4" onClick={closeDetail}>
                  Back to Announcements
                </Button>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                  <span className="font-semibold text-slate-900">
                    {detailQuery.data.publisherName}
                  </span>
                  <span>· {detailQuery.data.publisherRole}</span>
                  <span>
                    ·{' '}
                    {detailQuery.data.audienceType === 'all_students'
                      ? 'Institution-Wide (All Students)'
                      : `Event Registrants · ${detailQuery.data.eventTitle || ''}`}
                  </span>
                  {detailQuery.data.expiresAt && (
                    <span className="ml-auto font-mono text-slate-500">
                      Expires {new Date(detailQuery.data.expiresAt).toLocaleString()}
                    </span>
                  )}
                </div>

                <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
                  {detailQuery.data.bodySanitized}
                </div>

                <div className="flex items-center justify-between border-t border-slate-100 pt-4 text-xs text-slate-500">
                  <span>
                    Published{' '}
                    {detailQuery.data.publishedAt
                      ? new Date(detailQuery.data.publishedAt).toLocaleString()
                      : ''}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      toast.success('Marked as read');
                      closeDetail();
                    }}
                  >
                    Done
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};