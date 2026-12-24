import { requireAuth } from '../api/auth.js';
import {
  deleteMessage,
  getThread,
  listMessages,
  listThreads,
  markThreadRead,
  openThread,
  reportMessage,
} from '../api/messages.js';
import { listFriends } from '../api/social.js';
import { mountAppShell } from '../components/app-shell.js';
import { avatar, avatarLink, profileName } from '../components/avatar.js';
import { openGroupInfoDialog, openNewGroupDialog } from '../components/group-dialog.js';
import {
  attachmentView,
  createComposerExtras,
  messageActions,
  messageSummary,
  peerAvatar,
  replyQuote,
  senderOf,
  threadPeer,
} from '../components/message-parts.js';
import { getLanguage, t } from '../i18n/index.js';
import { el, icon, setBusy } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';
import { dateFormat } from '../utils/format.js';
import { askText, confirmAction, showNotice } from '../components/confirm-dialog.js';

const THREAD_POLL_MS = 3000;
const LIST_POLL_MS = 10_000;
const MAX_LENGTH = 2000;

const messenger = document.getElementById('messenger');
const threadList = document.getElementById('thread-list');
const threadView = document.getElementById('thread-view');
const errorEl = document.getElementById('messages-error');

let me = null;
let threads = [];
let friendsWithoutThread = [];
let active = null; // { thread, peer, messages: Map<id, msg>, lastId, firstId, hasOlder, els }
let pollTimer = 0;

function showError(message) {
  errorEl.textContent = message;
  errorEl.hidden = !message;
}

function timeLabel(iso) {
  const date = new Date(iso);
  const locale = getLanguage() === 'ka' ? 'ka' : 'en-GB';
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? dateFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(date)
    : dateFormat(locale, { day: 'numeric', month: 'short' }).format(date);
}

function preview(message, peer) {
  if (!message) return peer?.isGroup ? t('groups.memberCount', { count: peer.members.length }) : '';
  if (message.deleted) return t('messages.deleted');
  const mine = message.sender_id === me.id;
  const text = messageSummary(message);
  if (mine) return t('messages.youPrefix', { text });
  // In a group, say who wrote it: "Nino: see you at 5".
  const sender = senderOf(message.sender_id, peer);
  return sender ? t('groups.senderPrefix', { name: firstName(sender), text }) : text;
}

function firstName(user) {
  return user.display_name.split(/\s+/)[0] || user.display_name;
}

// --- thread list -------------------------------------------------------------------------

function renderThreadList() {
  const rows = threads.map((thread) => {
    const isActive = active?.thread.id === thread.id;
    const peer = threadPeer(thread);
    const link = el(
      'a',
      {
        className: `thread-row${isActive ? ' is-active' : ''}`,
        attrs: { href: `/messages.html?thread=${encodeURIComponent(thread.id)}` },
        on: {
          click: (event) => {
            event.preventDefault();
            void openThreadView(thread.id, { push: true });
          },
        },
      },
      [
        peerAvatar(peer),
        el('span', { className: 'thread-row__body' }, [
          el('span', { className: 'thread-row__top' }, [
            el('span', { className: 'thread-row__name', text: peer.display_name }),
            thread.last_message
              ? el('span', {
                  className: 'thread-row__time',
                  text: timeLabel(thread.last_message.created_at),
                })
              : null,
          ]),
          el('span', {
            className: `thread-row__preview${thread.unread_count ? ' is-unread' : ''}`,
            text: preview(thread.last_message, peer),
          }),
        ]),
        thread.unread_count
          ? el('span', {
              className: 'nav-count',
              text: String(thread.unread_count),
              attrs: { 'aria-label': t('messages.unreadBadge', { count: thread.unread_count }) },
            })
          : null,
      ],
    );
    if (isActive) link.setAttribute('aria-current', 'page');
    return el('li', {}, [link]);
  });

  const starters = friendsWithoutThread.map((friend) =>
    el('li', {}, [
      el(
        'button',
        {
          className: 'thread-row thread-row--start',
          attrs: { type: 'button' },
          on: { click: () => void startWith(friend.id) },
        },
        [
          avatar(friend),
          el('span', { className: 'thread-row__body' }, [
            el('span', { className: 'thread-row__name', text: friend.display_name }),
            el('span', { className: 'thread-row__preview', text: t('messages.startChat') }),
          ]),
          icon('send', 'thread-row__start-icon'),
        ],
      ),
    ]),
  );

  const children = [...rows];
  if (starters.length) {
    children.push(
      el('li', { className: 'thread-list__label', text: t('messages.yourFriends') }),
      ...starters,
    );
  }
  if (!children.length) {
    children.push(
      el('li', { className: 'thread-list__empty' }, [
        el('p', { text: t('messages.noFriends') }),
        el('a', {
          className: 'button button--primary button--sm',
          attrs: { href: '/friends.html' },
          text: t('share.addFriends'),
        }),
      ]),
    );
  }
  threadList.replaceChildren(...children);
}

async function loadThreadList() {
  const [threadData, friendData] = await Promise.all([listThreads(), listFriends()]);
  threads = threadData.items;
  const withThread = new Set(
    threads.filter((thread) => !thread.is_group).map((thread) => thread.user.id),
  );
  friendsWithoutThread = friendData.friends
    .map((entry) => entry.user)
    .filter((user) => !withThread.has(user.id));
  renderThreadList();
}

// --- thread view -------------------------------------------------------------------------

function renderEmptyView() {
  threadView.replaceChildren(
    el('div', { className: 'thread-empty' }, [
      el('span', { className: 'thread-empty__icon' }, [icon('chat')]),
      el('h2', { text: t('messages.pickTitle') }),
      el('p', { className: 'text-muted', text: t('messages.pickText') }),
    ]),
  );
}

function jumpTo(messageId) {
  const target = active?.els.items.querySelector(`[data-id="${messageId}"]`);
  if (!target) return;
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  target.classList.remove('is-flashing');
  void target.offsetWidth; // restart the highlight animation
  target.classList.add('is-flashing');
}

function bubble(message) {
  const mine = message.sender_id === me.id;
  const content = [];
  // In a group, other people's messages show who wrote them.
  const sender = !mine && active ? senderOf(message.sender_id, active.peer) : null;
  if (sender) content.push(el('span', { className: 'bubble__sender', text: sender.display_name }));
  if (message.reply_to && active) {
    content.push(replyQuote(message.reply_to, me, active.peer, jumpTo));
  }
  if (message.deleted) {
    content.push(el('p', { className: 'bubble__text', text: t('messages.deleted') }));
  } else {
    if (message.attachment) content.push(attachmentView(message.attachment));
    if (message.body) content.push(el('p', { className: 'bubble__text', text: message.body }));
  }
  content.push(
    el('time', {
      className: 'bubble__time',
      attrs: { datetime: message.created_at },
      text: timeLabel(message.created_at),
    }),
  );
  return el(
    'li',
    {
      className: `bubble ${mine ? 'bubble--mine' : 'bubble--theirs'}${
        message.deleted ? ' bubble--deleted' : ''
      }${sender ? ' bubble--with-avatar' : ''}`,
      attrs: { 'data-id': String(message.id) },
    },
    [
      sender ? avatarLink(sender, 'avatar--sm bubble__avatar') : null,
      el('div', { className: 'bubble__body' }, content),
      messageActions({
        mine,
        deleted: message.deleted,
        onReply: () => {
          if (!active?.thread.can_send) return;
          active.els.extras.setReply(message);
          active.els.input.focus();
        },
        onDelete: () => void removeMessage(message),
        onReport: () => void report(message),
      }),
    ],
  );
}

function scrollToEnd() {
  const scroller = active?.els.scroller;
  if (scroller) scroller.scrollTop = scroller.scrollHeight;
}

function isNearEnd() {
  const scroller = active?.els.scroller;
  return !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
}

function addMessages(items, { prepend = false } = {}) {
  const fresh = items.filter((message) => !active.messages.has(message.id));
  for (const message of items) active.messages.set(message.id, message);
  if (!fresh.length) return 0;
  const nodes = fresh.map(bubble);
  if (prepend) active.els.items.prepend(...nodes);
  else active.els.items.append(...nodes);
  active.lastId = Math.max(active.lastId, ...fresh.map((m) => m.id));
  active.firstId = Math.min(active.firstId, ...fresh.map((m) => m.id));
  active.els.empty.hidden = active.messages.size > 0;
  return fresh.length;
}

function replaceMessage(message) {
  active.messages.set(message.id, message);
  const node = active.els.items.querySelector(`[data-id="${message.id}"]`);
  node?.replaceWith(bubble(message));
}

async function removeMessage(message) {
  if (!(await confirmAction(t('messages.deleteConfirm'), { confirmLabel: t('common.delete') })))
    return;
  try {
    replaceMessage(await deleteMessage(message.id));
  } catch (error) {
    showError(errorMessage(error));
  }
}

async function report(message) {
  const reason = await askText(t('messages.reportPrompt'), {
    confirmLabel: t('messages.reportSubmit'),
  });
  if (reason === null) return;
  try {
    await reportMessage(message.id, reason.trim());
    void showNotice(t('messages.reported'));
  } catch (error) {
    showError(errorMessage(error));
  }
}

function buildThreadView(thread) {
  const back = el(
    'button',
    {
      className: 'icon-button messenger__back',
      attrs: { type: 'button', 'aria-label': t('messages.back') },
      on: {
        click: () => {
          closeThread();
          window.history.pushState(null, '', '/messages.html');
        },
      },
    },
    [icon('chevron_right', 'messenger__back-icon')],
  );
  const header = el('header', { className: 'thread-header' }, [back, ...headerParts(thread)]);

  const older = el('button', {
    className: 'button button--secondary button--sm thread-older',
    attrs: { type: 'button' },
    text: t('messages.older'),
  });
  older.hidden = true;
  const list = el('ol', { className: 'bubble-list', attrs: { 'aria-label': t('messages.title') } });
  const empty = el('p', { className: 'thread-empty__hint text-muted', text: t('messages.sayHi') });
  const scroller = el('div', { className: 'thread-scroll' }, [older, empty, list]);

  const input = el('textarea', {
    className: 'composer__input',
    attrs: {
      rows: '1',
      maxlength: String(MAX_LENGTH),
      'aria-label': t('messages.placeholder'),
      placeholder: t('messages.placeholder'),
    },
  });
  const send = el(
    'button',
    {
      className: 'button button--primary composer__send',
      attrs: { type: 'submit', 'aria-label': t('messages.send') },
    },
    [icon('send')],
  );
  const extras = createComposerExtras({
    me,
    other: threadPeer(thread),
    onError: showError,
    onChange: () => {
      send.disabled = !input.value.trim() && !extras.hasFile();
    },
  });
  const form = el('form', { className: 'composer', attrs: { novalidate: '' } }, [
    extras.attachButton,
    extras.fileInput,
    input,
    send,
  ]);
  input.addEventListener('paste', (event) => {
    if (thread.can_send && extras.takeFile(event.clipboardData)) event.preventDefault();
  });
  // Stay at the newest message when a photo above it finishes loading and grows.
  let atEnd = true;
  scroller.addEventListener('scroll', () => {
    atEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  });
  scroller.addEventListener(
    'load',
    () => {
      if (atEnd) scroller.scrollTop = scroller.scrollHeight;
    },
    true,
  );

  // Drop a photo or file on the conversation to attach it.
  for (const zone of [scroller, form]) {
    zone.addEventListener('dragover', (event) => {
      if (thread.can_send && event.dataTransfer?.types.includes('Files')) event.preventDefault();
    });
    zone.addEventListener('drop', (event) => {
      if (thread.can_send && extras.takeFile(event.dataTransfer)) {
        event.preventDefault();
        input.focus();
      }
    });
  }
  const closed = el('p', { className: 'composer__closed', text: t('messages.cannotSend') });
  form.hidden = !thread.can_send;
  closed.hidden = thread.can_send;

  const autoSize = () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
    input.classList.toggle('is-scrollable', input.scrollHeight > 160);
  };
  input.addEventListener('input', autoSize);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = input.value.trim();
    if ((!body && !extras.hasFile()) || send.classList.contains('is-loading')) return;
    showError('');
    setBusy(send, true);
    try {
      const message = await extras.send(thread.id, body);
      input.value = '';
      autoSize();
      addMessages([message]);
      scrollToEnd();
      void loadThreadList();
    } catch (error) {
      showError(errorMessage(error));
    } finally {
      setBusy(send, false);
      input.focus();
    }
  });

  older.addEventListener('click', async () => {
    setBusy(older, true);
    try {
      const previousHeight = scroller.scrollHeight;
      const data = await listMessages(thread.id, { before: active.firstId });
      addMessages(data.items, { prepend: true });
      active.hasOlder = data.items.length >= 50;
      older.hidden = !active.hasOlder;
      scroller.scrollTop = scroller.scrollHeight - previousHeight;
    } catch (error) {
      showError(errorMessage(error));
    } finally {
      setBusy(older, false);
    }
  });

  extras.bar.hidden = true;
  threadView.replaceChildren(header, scroller, closed, extras.bar, form);
  return { scroller, items: list, input, older, empty, extras, header, back };
}

/** Who the conversation is with: the person (linked to their profile) or the group. */
function headerParts(thread) {
  if (!thread.is_group) {
    return [
      avatarLink(thread.user),
      el('div', { className: 'thread-header__names' }, [
        el('h2', { className: 'thread-header__name' }, [profileName(thread.user)]),
        thread.user.username
          ? el('span', { className: 'text-muted', text: `@${thread.user.username}` })
          : null,
      ]),
    ];
  }
  const names = thread.members.filter((m) => m.id !== me.id).map(firstName);
  const shown = names.slice(0, 3).join(', ');
  const summary =
    names.length > 3 ? t('groups.namesAndMore', { names: shown, count: names.length - 3 }) : shown;
  const openInfo = () =>
    openGroupInfoDialog(active?.thread ?? thread, me, {
      onChange: (updated) => {
        if (!active || active.thread.id !== updated.id) return;
        active.thread = { ...active.thread, ...updated };
        active.peer = threadPeer(active.thread);
        active.els.header.replaceChildren(active.els.back, ...headerParts(active.thread));
        void loadThreadList();
      },
      onGone: () => {
        closeThread();
        window.history.pushState(null, '', '/messages.html');
        void loadThreadList();
      },
    });
  return [
    peerAvatar(threadPeer(thread)),
    el(
      'button',
      {
        className: 'thread-header__names thread-header__group',
        attrs: { type: 'button', title: t('groups.info') },
        on: { click: () => void openInfo() },
      },
      [
        el('h2', { className: 'thread-header__name', text: thread.title }),
        el('span', { className: 'text-muted thread-header__members', text: summary }),
      ],
    ),
    el(
      'button',
      {
        className: 'icon-button thread-header__info',
        attrs: { type: 'button', 'aria-label': t('groups.info'), title: t('groups.info') },
        on: { click: () => void openInfo() },
      },
      [icon('group', 'icon--sm')],
    ),
  ];
}

function closeThread() {
  window.clearInterval(pollTimer);
  active = null;
  messenger.classList.remove('is-thread-open');
  renderEmptyView();
  renderThreadList();
}

async function markRead() {
  if (!active) return;
  try {
    await markThreadRead(active.thread.id);
    document.dispatchEvent(new Event('app:unreadchange'));
  } catch {
    // Marking read again on the next poll is enough.
  }
}

async function poll() {
  if (!active || document.hidden) return;
  const threadId = active.thread.id;
  try {
    const data = await listMessages(threadId, { after: active.lastId });
    if (active?.thread.id !== threadId) return;
    const stick = isNearEnd();
    const added = addMessages(data.items);
    if (added) {
      if (stick) scrollToEnd();
      if (data.items.some((m) => m.sender_id !== me.id)) void markRead();
    }
  } catch {
    // Network hiccup: try again on the next tick.
  }
}

async function openThreadView(threadId, { push = false } = {}) {
  showError('');
  window.clearInterval(pollTimer);
  let thread;
  try {
    thread = await getThread(threadId);
  } catch (error) {
    showError(errorMessage(error));
    return;
  }
  const els = buildThreadView(thread);
  active = {
    thread,
    peer: threadPeer(thread),
    messages: new Map(),
    lastId: 0,
    firstId: Number.MAX_SAFE_INTEGER,
    hasOlder: false,
    els,
  };
  messenger.classList.add('is-thread-open');
  if (push)
    window.history.pushState(null, '', `/messages.html?thread=${encodeURIComponent(threadId)}`);

  const data = await listMessages(threadId);
  addMessages(data.items);
  active.hasOlder = data.items.length >= 50;
  els.older.hidden = !active.hasOlder;
  scrollToEnd();
  renderThreadList();
  if (thread.unread_count) {
    await markRead();
    void loadThreadList();
  }
  if (thread.can_send) els.input.focus();
  pollTimer = window.setInterval(poll, THREAD_POLL_MS);
}

async function startWith(userId) {
  showError('');
  try {
    const thread = await openThread(userId);
    await openThreadView(thread.id, { push: true });
  } catch (error) {
    showError(errorMessage(error));
  }
}

async function routeFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const threadId = params.get('thread');
  const userId = params.get('user');
  if (userId) {
    try {
      const thread = await openThread(userId);
      window.history.replaceState(
        null,
        '',
        `/messages.html?thread=${encodeURIComponent(thread.id)}`,
      );
      await openThreadView(thread.id);
    } catch (error) {
      showError(errorMessage(error));
      renderEmptyView();
    }
  } else if (threadId) {
    await openThreadView(threadId);
  } else {
    closeThread();
  }
}

window.addEventListener('popstate', () => void routeFromUrl());
document.addEventListener('visibilitychange', () => void poll());
document.addEventListener('app:languagechange', () => {
  renderThreadList();
  if (active) void openThreadView(active.thread.id);
  else renderEmptyView();
});

function mountNewGroupButton() {
  const heading = document.getElementById('threads-heading');
  const button = el(
    'button',
    {
      className: 'button button--secondary button--sm messenger__new-group',
      attrs: { type: 'button' },
      on: {
        click: () =>
          void openNewGroupDialog({
            onCreated: async (thread) => {
              await loadThreadList();
              await openThreadView(thread.id, { push: true });
            },
          }),
      },
    },
    [icon('group', 'icon--sm'), el('span', { text: t('groups.new') })],
  );
  const top = el('div', { className: 'messenger__top' });
  heading.replaceWith(top);
  top.append(heading, button);
  document.addEventListener('app:languagechange', () => {
    button.querySelector('span').textContent = t('groups.new');
  });
}

me = await requireAuth();
mountAppShell({ activeNav: 'messages', titleKey: 'messages.documentTitle', user: me });
mountNewGroupButton();
try {
  await loadThreadList();
  await routeFromUrl();
} catch (error) {
  showError(errorMessage(error));
}
window.setInterval(() => {
  if (!document.hidden) void loadThreadList().catch(() => {});
}, LIST_POLL_MS);
