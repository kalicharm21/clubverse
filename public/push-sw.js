const DEFAULT_LINK = '/app/student/announcements';

function sanitizeAppLink(rawLink) {
  if (typeof rawLink !== 'string') {
    return DEFAULT_LINK;
  }
  const trimmed = rawLink.trim();
  if (!trimmed.startsWith('/app/') || trimmed.startsWith('//')) {
    return DEFAULT_LINK;
  }
  return trimmed;
}

self.addEventListener('push', (event) => {
  if (!event.data) {
    return;
  }

  let payload = {
    title: 'CampusVerse',
    body: 'New CampusVerse update available.',
    link: DEFAULT_LINK,
  };

  try {
    const parsed = event.data.json();
    if (parsed && typeof parsed === 'object') {
      if (typeof parsed.title === 'string' && parsed.title.trim()) {
        payload.title = parsed.title.trim();
      }
      if (typeof parsed.body === 'string' && parsed.body.trim()) {
        payload.body = parsed.body.trim();
      }
      payload.link = sanitizeAppLink(parsed.link);
    }
  } catch {
    const fallbackText = event.data.text();
    if (fallbackText && fallbackText.trim()) {
      payload.body = fallbackText.trim();
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      data: {
        link: payload.link,
      },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const targetUrl = sanitizeAppLink(event.notification?.data?.link);

  event.waitUntil(
    self.clients.matchAll({type: 'window', includeUncontrolled: true}).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus().then((focusedClient) => {
            if (focusedClient && 'navigate' in focusedClient) {
              return focusedClient.navigate(targetUrl).catch(() => focusedClient);
            }
            return focusedClient;
          });
        }
      }

      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }

      return undefined;
    }),
  );
});