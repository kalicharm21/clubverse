import type {DataAdapter} from '../adapters/DataAdapter.ts';

const MAX_ACTIVE_WORKERS = 1;
const OUTBOX_BATCH_SIZE = 100;
const CLEANUP_BATCH_SIZE = 100;
const WORKER_POLL_INTERVAL_MS = 15_000;
const EXPIRY_CLEANUP_INTERVAL_MS = 60_000;
const MIN_BACKOFF_MS = 15_000;
const MAX_BACKOFF_MS = 120_000;

let activeWorkers = 0;
let cleanupInFlight = false;
let outboxBackoffUntil = 0;
let outboxFailureStreak = 0;
let cleanupBackoffUntil = 0;
let cleanupFailureStreak = 0;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let cleanupTimer: ReturnType<typeof setInterval> | null = null;

interface WebPushClient {
  setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
  sendNotification(
    subscription: {endpoint: string; keys: {p256dh: string; auth: string}},
    payload?: string,
  ): Promise<unknown>;
}

function nextBackoffMs(streak: number): number {
  const exp = Math.min(Math.max(streak - 1, 0), 4);
  return Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * 2 ** exp);
}

async function deliverPushTargetsBounded(
  adapter: DataAdapter,
  targets: Array<{
    subscriptionId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    title: string;
    body: string;
    link: string;
  }>,
): Promise<void> {
  if (targets.length === 0) return;

  const vapidPublicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!vapidPublicKey || !vapidPrivateKey) {
    return;
  }

  let webpush: WebPushClient | null = null;
  try {
    const pkgName = 'web-push';
    const imported = (await import(/* @vite-ignore */ pkgName)) as {
      default?: WebPushClient;
    } & Partial<WebPushClient>;
    webpush = imported.default ?? (imported as WebPushClient);
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT?.trim() || 'mailto:support@campusverse.app',
      vapidPublicKey,
      vapidPrivateKey,
    );
  } catch {
    return;
  }

  const CONCURRENCY = 10;
  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    const chunk = targets.slice(i, i + CONCURRENCY);
    await Promise.allSettled(
      chunk.map(async (target) => {
        try {
          await webpush!.sendNotification(
            {
              endpoint: target.endpoint,
              keys: {p256dh: target.p256dh, auth: target.auth},
            },
            JSON.stringify({
              title: target.title,
              body: target.body,
              link: target.link,
            }),
          );
        } catch (err: unknown) {
          const statusCode =
            typeof err === 'object' && err !== null && 'statusCode' in err
              ? Number((err as {statusCode?: number}).statusCode)
              : 0;
          if (
            (statusCode === 404 || statusCode === 410) &&
            typeof adapter.deactivatePushSubscriptionById === 'function'
          ) {
            await adapter.deactivatePushSubscriptionById(target.subscriptionId);
          }
        }
      }),
    );
  }
}

export function triggerOutboxDrain(adapter: DataAdapter, force = false): void {
  if (typeof adapter.processNextOutboxBatch !== 'function') return;
  if (!force && Date.now() < outboxBackoffUntil) return;
  if (activeWorkers >= MAX_ACTIVE_WORKERS) return;
  activeWorkers += 1;

  void (async () => {
    try {
      let keepDraining = true;
      let iterations = 0;
      const MAX_ITERATIONS_PER_WAKE = 50;

      while (keepDraining && iterations < MAX_ITERATIONS_PER_WAKE) {
        iterations += 1;
        const result = await adapter.processNextOutboxBatch(OUTBOX_BATCH_SIZE);
        if (!result.jobId) {
          keepDraining = false;
          break;
        }
        if (result.pushTargets.length > 0) {
          await deliverPushTargetsBounded(adapter, result.pushTargets);
        }
        keepDraining = result.hasMore;
      }

      outboxFailureStreak = 0;
      outboxBackoffUntil = 0;
    } catch (err) {
      outboxFailureStreak += 1;
      const delayMs = nextBackoffMs(outboxFailureStreak);
      outboxBackoffUntil = Date.now() + delayMs;
      console.warn(
        JSON.stringify({
          level: 'warn',
          event: 'outbox_worker_batch_error',
          backoffMs: delayMs,
          message: err instanceof Error ? err.message : 'unknown_error',
        }),
      );
    } finally {
      activeWorkers = Math.max(0, activeWorkers - 1);
    }
  })();
}

export function startBackgroundMaintenanceWorkers(adapter: DataAdapter): () => void {
  const runCleanup = () => {
    if (typeof adapter.cleanupExpiredAnnouncements !== 'function') return;
    if (cleanupInFlight || Date.now() < cleanupBackoffUntil) return;
    cleanupInFlight = true;

    void Promise.resolve()
      .then(() => adapter.cleanupExpiredAnnouncements(CLEANUP_BATCH_SIZE))
      .then(() => {
        cleanupFailureStreak = 0;
        cleanupBackoffUntil = 0;
      })
      .catch((err) => {
        cleanupFailureStreak += 1;
        const delayMs = nextBackoffMs(cleanupFailureStreak);
        cleanupBackoffUntil = Date.now() + delayMs;
        console.warn(
          JSON.stringify({
            level: 'warn',
            event: 'announcement_expiry_cleanup_error',
            backoffMs: delayMs,
            message: err instanceof Error ? err.message : 'unknown_error',
          }),
        );
      })
      .finally(() => {
        cleanupInFlight = false;
      });
  };

  if (!pollTimer) {
    triggerOutboxDrain(adapter, true);
    runCleanup();

    pollTimer = setInterval(() => {
      triggerOutboxDrain(adapter, false);
    }, WORKER_POLL_INTERVAL_MS);
    pollTimer.unref?.();
  }

  if (!cleanupTimer) {
    cleanupTimer = setInterval(runCleanup, EXPIRY_CLEANUP_INTERVAL_MS);
    cleanupTimer.unref?.();
  }

  return () => {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (cleanupTimer) {
      clearInterval(cleanupTimer);
      cleanupTimer = null;
    }
  };
}