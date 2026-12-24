// Top-bar notifications dropdown (FR-NOTIF-1).

import {
  deleteNotification,
  getUnreadCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../api/notifications.js';
import { getLanguage, t } from '../i18n/index.js';
import { el, icon } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';
import { dateFormat, formatDateTime } from '../utils/format.js';

/** Icon and colour for each kind of notification. */
const KINDS = {
  message_received: { icon: 'chat', tone: 'primary' },
  friend_request: { icon: 'person_add', tone: 'primary' },
  friend_accepted: { icon: 'group', tone: 'primary' },
  item_shared: { icon: 'share', tone: 'info' },
  competition_invite: { icon: 'emoji_events', tone: 'warning' },
  document_ready: { icon: 'description', tone: 'success' },
  note_ready: { icon: 'menu_book', tone: 'success' },
  quiz_ready: { icon: 'quiz', tone: 'success' },
  deck_ready: { icon: 'style', tone: 'success' },
  document_failed: { icon: 'error', tone: 'error' },
  note_failed: { icon: 'error', tone: 'error' },
  quiz_failed: { icon: 'error', tone: 'error' },
  deck_failed: { icon: 'error', tone: 'error' },
};
const DEFAULT_KIND = { icon: 'notifications', tone: 'primary' };

/** Counts above 9 show as "9+", like other messaging apps. */
function countLabel(count) {
  return count > 9 ? '9+' : String(count);
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** "Today", "Yesterday" or "Earlier", for grouping. */
function dayLabel(date) {
  const days = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return t('notif.today');
  if (days === 1) return t('notif.yesterday');
  return t('notif.earlier');
}

/** "Just now", "5 min ago", "3 hours ago", "2 days ago", then the date. */
function relativeTime(date) {
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return t('notif.justNow');
  if (seconds < 3600) return t('notif.minutesAgo', { n: Math.floor(seconds / 60) });
  if (seconds < 86_400) return t('notif.hoursAgo', { n: Math.floor(seconds / 3600) });
  if (seconds < 7 * 86_400) return t('notif.daysAgo', { n: Math.floor(seconds / 86_400) });
  return dateFormat(getLanguage(), { day: 'numeric', month: 'short' }).format(date);
}

/**
 * @param {HTMLElement} mountPoint
 */
export function mountNotificationsPanel(mountPoint) {
  const badge = el('span', { className: 'notif-badge', attrs: { hidden: '' } });
  const toggle = el(
    'button',
    {
      className: 'icon-button',
      attrs: {
        type: 'button',
        'aria-haspopup': 'true',
        'aria-expanded': 'false',
        'aria-controls': 'notifications-panel',
        'data-i18n-attr': 'aria-label:notif.open',
      },
    },
    [icon('notifications'), badge],
  );

  const panel = el('div', {
    className: 'notif-panel',
    attrs: { id: 'notifications-panel', hidden: '', role: 'region' },
  });

  const wrap = el('div', { className: 'notif-wrap' }, [toggle, panel]);
  mountPoint.replaceChildren(wrap);

  let open = false;

  function setBadge(count) {
    if (count > 0) {
      badge.hidden = false;
      badge.textContent = count > 99 ? '99+' : String(count);
    } else {
      badge.hidden = true;
      badge.textContent = '';
    }
  }

  /** The message with the person's name or the item's title in bold. */
  function messageFor(item) {
    const marker = '\u0000';
    const count = item.count ?? 1;
    // Group messages name the group: "New messages in Biology finals".
    const base =
      item.event_type === 'message_received' && item.resource_type === 'group_thread'
        ? 'notif.event.group_message'
        : `notif.event.${item.event_type}`;
    const key = count > 1 && item.event_type === 'message_received' ? `${base}_many` : base;
    const template = t(key, { title: marker, count: countLabel(count) });
    const title = item.resource_title || t('notif.untitled');
    const [before, after = ''] = template.split(marker);
    return [before, el('strong', { text: title }), after].filter((part) => part !== '');
  }

  async function refreshUnread() {
    try {
      const data = await getUnreadCount();
      setBadge(data.unread_count);
    } catch {
      // Keep the last badge value if the poll fails.
    }
  }

  async function markAll() {
    await markAllNotificationsRead();
    await renderPanel();
    await refreshUnread();
  }

  function item(entry) {
    const kind = KINDS[entry.event_type] ?? DEFAULT_KIND;
    const created = new Date(entry.created_at);
    const unread = !entry.read_at;
    const dismiss = el(
      'button',
      {
        className: 'notif-item__dismiss',
        attrs: { type: 'button', 'aria-label': t('notif.delete'), title: t('notif.delete') },
        on: {
          click: async (event) => {
            event.preventDefault();
            event.stopPropagation();
            await deleteNotification(entry.id);
            await renderPanel();
            await refreshUnread();
          },
        },
      },
      [icon('close', 'icon--sm')],
    );
    return el('li', { className: `notif-item${unread ? ' notif-item--unread' : ''}` }, [
      el(
        'a',
        {
          className: 'notif-item__link',
          attrs: { href: entry.href || '#' },
          on: {
            click: async () => {
              if (unread) {
                await markNotificationRead(entry.id);
                await refreshUnread();
              }
            },
          },
        },
        [
          el('span', { className: `notif-item__icon notif-item__icon--${kind.tone}` }, [
            icon(kind.icon, 'icon--sm'),
            (entry.count ?? 1) > 1
              ? el('span', {
                  className: 'notif-item__count',
                  attrs: { 'aria-hidden': 'true' },
                  text: countLabel(entry.count),
                })
              : null,
          ]),
          el('span', { className: 'notif-item__body' }, [
            el('span', { className: 'notif-item__text' }, messageFor(entry)),
            el('time', {
              className: 'notif-item__time',
              attrs: {
                datetime: entry.created_at,
                title: formatDateTime(created, getLanguage()),
              },
              text: relativeTime(created),
            }),
          ]),
          unread
            ? el('span', {
                className: 'notif-item__dot',
                attrs: { 'aria-label': t('notif.unread') },
              })
            : null,
        ],
      ),
      dismiss,
    ]);
  }

  async function renderPanel() {
    const count = el('span', { className: 'notif-panel__count', attrs: { hidden: '' } });
    const markAllButton = el(
      'button',
      {
        className: 'notif-panel__mark-all',
        attrs: { type: 'button', hidden: '', title: t('notif.markAllRead') },
        on: { click: () => void markAll() },
      },
      [icon('check', 'icon--sm'), el('span', { text: t('notif.markAllShort') })],
    );
    panel.replaceChildren(
      el('div', { className: 'notif-panel__header' }, [
        el('h2', { className: 'notif-panel__title' }, [
          el('span', { text: t('notif.title') }),
          count,
        ]),
        markAllButton,
      ]),
    );
    try {
      const data = await listNotifications();
      setBadge(data.unread_count);
      count.hidden = markAllButton.hidden = data.unread_count === 0;
      count.textContent = String(data.unread_count);
      if (!data.items.length) {
        panel.append(
          el('div', { className: 'notif-panel__empty' }, [
            el('span', { className: 'notif-panel__empty-icon' }, [icon('notifications')]),
            el('p', { text: t('notif.empty') }),
          ]),
        );
        return;
      }
      const groups = new Map();
      for (const entry of data.items) {
        const label = dayLabel(new Date(entry.created_at));
        if (!groups.has(label)) groups.set(label, []);
        groups.get(label).push(entry);
      }
      const body = el('div', { className: 'notif-panel__body' });
      for (const [label, entries] of groups) {
        body.append(
          el('p', { className: 'notif-panel__group', text: label }),
          el('ul', { className: 'notif-panel__list' }, entries.map(item)),
        );
      }
      panel.append(body);
    } catch (error) {
      panel.append(
        el('p', {
          className: 'notif-panel__empty text-body-sm text-muted',
          text: errorMessage(error),
        }),
      );
    }
  }

  async function setOpen(next) {
    open = next;
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) {
      await renderPanel();
    }
  }

  toggle.addEventListener('click', () => {
    void setOpen(!open);
  });

  document.addEventListener('click', (event) => {
    if (!wrap.contains(/** @type {Node} */ (event.target)) && open) {
      void setOpen(false);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && open) {
      void setOpen(false);
    }
  });

  document.addEventListener('app:languagechange', () => {
    if (open) void renderPanel();
  });

  // A new direct message also adds an entry to the bell.
  document.addEventListener('app:newmessage', () => void refreshUnread());

  void refreshUnread();
  // Faster than once a minute so long document processing updates the badge sooner.
  window.setInterval(() => {
    void refreshUnread();
  }, 15_000);
}
