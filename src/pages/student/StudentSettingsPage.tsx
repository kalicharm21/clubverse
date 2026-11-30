import React, {useState} from 'react';
import {zodResolver} from '@hookform/resolvers/zod';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  LogOut,
  Smartphone,
  UserMinus,
} from 'lucide-react';
import {useForm} from 'react-hook-form';
import {useNavigate} from 'react-router-dom';
import {z} from 'zod';
import {updateProfileSchema} from '../../../shared/schemas/validation.ts';
import type {NotificationPreferences} from '../../../shared/types/domain.ts';
import {apiClient} from '../../adapters/ApiDataAdapter.ts';
import {Button} from '../../components/ui/Button.tsx';
import {LoadingSkeleton} from '../../components/ui/Feedback.tsx';
import {Card, Input} from '../../components/ui/FormControls.tsx';
import {useAuth} from '../../context/AuthContext.tsx';
import {useToast} from '../../context/ToastContext.tsx';

type ProfileFormValues = z.infer<typeof updateProfileSchema>;

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return '';
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const StudentSettingsPage: React.FC = () => {
  const {user, followedClubIds, refreshSession, logout} = useAuth();
  const {toast} = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [pushBusy, setPushBusy] = useState(false);

  const browserSupportsPush =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;

  const {data: clubs = []} = useQuery({
    queryKey: ['clubs'],
    queryFn: () => apiClient.listClubs(),
  });

  const prefsQuery = useQuery({
    queryKey: ['notification-preferences', user?.id],
    queryFn: () => apiClient.getNotificationPreferences(),
    enabled: Boolean(user),
  });

  const pushStatusQuery = useQuery({
    queryKey: ['push-subscription-status', user?.id],
    queryFn: () => apiClient.getPushSubscriptionStatus(),
    enabled: Boolean(user),
  });

  const followedClubs = clubs.filter((c) => followedClubIds.includes(c.id));

  const {
    register,
    handleSubmit,
    formState: {errors, isSubmitting},
  } = useForm<ProfileFormValues>({
    resolver: zodResolver(updateProfileSchema),
    values: {
      name: user?.name || '',
      department: user?.department || '',
      yearOfStudy: user?.yearOfStudy || '',
    },
  });

  const updateMutation = useMutation({
    mutationFn: (values: ProfileFormValues) => apiClient.updateMyProfile(values),
    onSuccess: async () => {
      await refreshSession();
      toast.success('Student profile updated');
    },
    onError: (err) => {
      toast.error('Profile update failed', err instanceof Error ? err.message : undefined);
    },
  });

  const prefsMutation = useMutation({
    mutationFn: (
      updates: Partial<
        Pick<
          NotificationPreferences,
          'inAppAnnouncements' | 'inAppInvitations' | 'pushAnnouncements' | 'pushInvitations'
        >
      >,
    ) => apiClient.updateNotificationPreferences(updates),
    onSuccess: (updated) => {
      queryClient.setQueryData(['notification-preferences', user?.id], updated);
      toast.success('Notification preferences saved');
    },
    onError: (err) => {
      toast.error(
        'Failed to save preferences',
        err instanceof Error ? err.message : undefined,
      );
    },
  });

  const unfollowMutation = useMutation({
    mutationFn: (clubId: string) => apiClient.unfollowClub(clubId),
    onSuccess: async () => {
      await refreshSession();
      await queryClient.invalidateQueries({queryKey: ['clubs']});
      toast.info('Club unfollowed');
    },
  });

  const handleEnableBrowserPush = async () => {
    if (!browserSupportsPush) {
      toast.error('Web Push is not supported in this browser');
      return;
    }

    const vapidPublicKey = pushStatusQuery.data?.vapidPublicKey;
    if (!vapidPublicKey) {
      toast.info(
        'Push server keys not configured yet',
        'In-app notifications remain active across CampusVerse.',
      );
      return;
    }

    setPushBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        toast.info(
          'Browser notification permission not granted',
          'You will still receive all announcements and invitations inside CampusVerse.',
        );
        return;
      }

      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        });
      }

      const p256dh = arrayBufferToBase64Url(subscription.getKey('p256dh'));
      const auth = arrayBufferToBase64Url(subscription.getKey('auth'));

      await apiClient.subscribePush({
        endpoint: subscription.endpoint,
        keys: {p256dh, auth},
      });

      await queryClient.invalidateQueries({queryKey: ['push-subscription-status']});
      toast.success('PWA push notifications enabled on this device');
    } catch (err) {
      toast.error(
        'Could not enable push notifications',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisableBrowserPush = async () => {
    setPushBusy(true);
    try {
      let currentEndpoint: string | undefined;
      if (browserSupportsPush) {
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        if (subscription) {
          currentEndpoint = subscription.endpoint;
          await subscription.unsubscribe();
        }
      }

      await apiClient.unsubscribePush(currentEndpoint);
      await queryClient.invalidateQueries({queryKey: ['push-subscription-status']});
      toast.info('Push notifications disabled for this device');
    } catch (err) {
      toast.error(
        'Could not disable push notifications',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const prefs = prefsQuery.data;
  const pushStatus = pushStatusQuery.data;
  const permissionDenied =
    browserSupportsPush && typeof Notification !== 'undefined' && Notification.permission === 'denied';

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Student Settings</h1>
        <p className="mt-1 text-sm text-slate-600">
          Update your profile information, manage notification channels, and review followed clubs.
        </p>
      </div>

      {/* Profile Details */}
      <Card className="p-6">
        <h2 className="font-display text-base font-semibold text-slate-900">Profile Details</h2>
        <form
          onSubmit={handleSubmit((vals) => updateMutation.mutate(vals))}
          className="mt-4 space-y-4"
        >
          <Input label="Full Name" error={errors.name?.message} {...register('name')} />
          <Input
            label="Institutional Email"
            value={user?.email || ''}
            disabled
            hint="Institutional email is managed by university identity."
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Department"
              error={errors.department?.message}
              {...register('department')}
            />
            <Input
              label="Year of Study"
              error={errors.yearOfStudy?.message}
              {...register('yearOfStudy')}
            />
          </div>
          <Button type="submit" loading={isSubmitting || updateMutation.isPending}>
            Save Profile Changes
          </Button>
        </form>
      </Card>

      {/* Notification Preferences & PWA Web Push */}
      <Card className="p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Notifications &amp; PWA Push Alerts
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Control how you receive official campus announcements, event registrant notices, and
              club role invitations. In-app alerts stay active even if browser push is disabled.
            </p>
          </div>
          <Bell className="h-5 w-5 shrink-0 text-violet-700" />
        </div>

        {/* PWA Device Subscription Control */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700">
                <Smartphone className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Browser &amp; Lock-Screen Push Notifications
                </p>
                <p className="text-xs text-slate-500">
                  {!browserSupportsPush
                    ? 'Your current browser does not support Web Push.'
                    : permissionDenied
                      ? 'Notifications are blocked in your browser site settings.'
                      : pushStatus && pushStatus.activeDevicesCount > 0
                        ? `Active on ${pushStatus.activeDevicesCount} registered device(s).`
                        : 'Get alerted immediately when an announcement is published for your events.'}
                </p>
              </div>
            </div>

            {browserSupportsPush && !permissionDenied && (
              <div className="flex items-center gap-2">
                {pushStatus && pushStatus.activeDevicesCount > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    loading={pushBusy}
                    onClick={() => void handleDisableBrowserPush()}
                  >
                    <BellOff className="h-3.5 w-3.5 text-slate-600" />
                    Disable Push
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    loading={pushBusy}
                    onClick={() => void handleEnableBrowserPush()}
                  >
                    <BellRing className="h-3.5 w-3.5" />
                    Enable Push Alerts
                  </Button>
                )}
              </div>
            )}
          </div>

          {pushStatus && pushStatus.devices.length > 0 && (
            <div className="mt-3 border-t border-slate-200/80 pt-3 space-y-1.5">
              {pushStatus.devices.map((dev) => (
                <div
                  key={dev.id}
                  className="flex items-center justify-between text-[11px] text-slate-500"
                >
                  <span className="inline-flex items-center gap-1.5 truncate max-w-md">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    <span className="truncate">{dev.userAgent}</span>
                  </span>
                  <span className="font-mono shrink-0">
                    Added {new Date(dev.createdAt).toLocaleDateString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Category Toggles */}
        {prefsQuery.isLoading || !prefs ? (
          <LoadingSkeleton rows={2} />
        ) : (
          <div className="divide-y divide-slate-100 border-t border-slate-100">
            <div className="flex items-center justify-between py-3.5">
              <div>
                <p className="text-sm font-medium text-slate-900">
                  In-App Announcement Alerts
                </p>
                <p className="text-xs text-slate-500">
                  Show institution-wide and event-specific announcements in your notification bell.
                </p>
              </div>
              <input
                type="checkbox"
                checked={prefs.inAppAnnouncements}
                disabled={prefsMutation.isPending}
                onChange={(e) =>
                  prefsMutation.mutate({inAppAnnouncements: e.target.checked})
                }
                className="h-4 w-4 rounded border-slate-300 text-violet-700 focus:ring-violet-600"
              />
            </div>

            <div className="flex items-center justify-between py-3.5">
              <div>
                <p className="text-sm font-medium text-slate-900">
                  Push Alerts for Announcements
                </p>
                <p className="text-xs text-slate-500">
                  Deliver privacy-safe lock-screen notifications when new announcements go live.
                </p>
              </div>
              <input
                type="checkbox"
                checked={prefs.pushAnnouncements}
                disabled={prefsMutation.isPending}
                onChange={(e) =>
                  prefsMutation.mutate({pushAnnouncements: e.target.checked})
                }
                className="h-4 w-4 rounded border-slate-300 text-violet-700 focus:ring-violet-600"
              />
            </div>

            <div className="flex items-center justify-between py-3.5">
              <div>
                <p className="text-sm font-medium text-slate-900">
                  In-App Club Role Invitations
                </p>
                <p className="text-xs text-slate-500">
                  Notify you when a Club President or Super Admin invites you to a team role.
                </p>
              </div>
              <input
                type="checkbox"
                checked={prefs.inAppInvitations}
                disabled={prefsMutation.isPending}
                onChange={(e) =>
                  prefsMutation.mutate({inAppInvitations: e.target.checked})
                }
                className="h-4 w-4 rounded border-slate-300 text-violet-700 focus:ring-violet-600"
              />
            </div>

            <div className="flex items-center justify-between py-3.5">
              <div>
                <p className="text-sm font-medium text-slate-900">
                  Push Alerts for Club Invitations
                </p>
                <p className="text-xs text-slate-500">
                  Receive a device push notification when you are invited to join a club.
                </p>
              </div>
              <input
                type="checkbox"
                checked={prefs.pushInvitations}
                disabled={prefsMutation.isPending}
                onChange={(e) =>
                  prefsMutation.mutate({pushInvitations: e.target.checked})
                }
                className="h-4 w-4 rounded border-slate-300 text-violet-700 focus:ring-violet-600"
              />
            </div>
          </div>
        )}
      </Card>

      {/* Followed Clubs */}
      <Card className="p-6">
        <h2 className="font-display text-base font-semibold text-slate-900">
          Followed Clubs ({followedClubs.length}/2)
        </h2>
        {followedClubs.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">You are not following any clubs.</p>
        ) : (
          <div className="mt-4 divide-y divide-slate-100">
            {followedClubs.map((club) => (
              <div key={club.id} className="flex items-center justify-between py-3">
                <div>
                  <p className="text-sm font-medium text-slate-900">{club.name}</p>
                  <p className="text-xs text-slate-500">{club.category}</p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => unfollowMutation.mutate(club.id)}
                >
                  <UserMinus className="h-3.5 w-3.5" />
                  Unfollow
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Account Session */}
      <Card className="p-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">Account Session</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Student ID {user?.studentId} · Verified institutional session
          </p>
        </div>
        <Button variant="danger" onClick={() => void handleLogout()}>
          <LogOut className="h-4 w-4" />
          Sign Out
        </Button>
      </Card>
    </div>
  );
};