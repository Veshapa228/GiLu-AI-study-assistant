// Docked chat (like Facebook or Roblox on PC): a "Chats" button in the bottom-right corner and
// small chat windows beside it, so people can keep talking while they use other pages.
// Open windows, which are minimised and unsent drafts survive page changes via sessionStorage.
// The full Messages page keeps its own two-column view, so the dock is not shown there.
// The AI Chat page is also skipped: the dock launcher sits over the Send button.

import {
  deleteMessage,
  getThread,
  listMessages,
  listThreads,
  markThreadRead,
  openThread,
} from '../api/messages.js';
import { listFriends } from '../api/social.js';
import { getLanguage, t } from '../i18n/index.js';
import { el, icon } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';
import {
  attachmentView,
  createComposerExtras,
  messageActions,
  messageSummary,
  peerAvatar,
  replyQuote,
  senderOf,
  threadPeer,
} from './message-parts.js';
import { confirmAction, showNotice } from './confirm-dialog.js';
import { getPreference } from '../preferences.js';
import { dateFormat } from '../utils/format.js';

const STORAGE_KEY = 'studymint.chatDock';
const POLL_MS = 3000;
const MESSAGE_MAX = 4000;
// The dock needs room for at least one window beside the button; phones use the Messages page.
const dockMedia = window.matchMedia('(min-width: 700px)');

let me = null;
let root = null;
let windowsEl = null;
let launcher = null;
let panel = null;
let pollTimer = 0;
const windows = new Map(); // thread id -> chat window state

// --- saved state ---------------------------------------------------------------------------

function loadState() {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) || '{}');
    return {
      open: Array.isArray(saved.open) ? saved.open : [],
      drafts: saved.drafts && typeof saved.drafts === 'object' ? saved.drafts : {},
    };
  } catch {
    return { open: [], drafts: {} };
  }
}

function saveState() {
  const drafts = {};
  const open = [];
  for (const chat of windows.values()) {
    open.push({ id: chat.id, minimized: chat.minimized });
    if (chat.input.value.trim()) drafts[chat.id] = chat.input.value;
  }
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ open, drafts }));
  } catch {
    // Private mode or full storage: the dock still works, it just forgets on page change.
  }
}

/** Most windows that fit next to the Chats button at the current width. */
function maxWindows() {
  const room = window.innerWidth - 220; // the Chats button and the page margins
  return Math.max(1, Math.min(3, Math.floor(room / 340)));
}

// --- public API ----------------------------------------------------------------------------

/** True when the dock is on this page and wide enough to use. */
export function chatDockAvailable() {
  return Boolean(root?.isConnected) && dockMedia.matches;
}

/** True when this conversation is open and expanded, so a pop-up for it would be noise. */
export function isThreadVisibleInDock(threadId) {
  const chat = windows.get(threadId);
  return Boolean(chat && !chat.minimized && !document.hidden && chatDockAvailable());
}

/**
 * Open a conversation in the dock, falling back to the Messages page where there is no dock.
 * @param {{ threadId?: string, userId?: string }} target
 */
export async function openChat({ threadId, userId }) {
  if (!chatDockAvailable()) {
    const query = threadId
      ? `thread=${encodeURIComponent(threadId)}`
      : `user=${encodeURIComponent(userId)}`;
    window.location.assign(`/messages.html?${query}`);
    return;
  }
  try {
    const thread = threadId ? await getThread(threadId) : await openThread(userId);
    closePanel();
    addWindow(thread, { minimized: false, focus: true });
  } catch (error) {
    void showNotice(errorMessage(error));
  }
}

// --- chat windows --------------------------------------------------------------------------

function formatTime(iso) {
  const date = new Date(iso);
  const sameDay = date.toDateString() === new Date().toDateString();
  return dateFormat(getLanguage(), {
    ...(sameDay ? {} : { day: 'numeric', month: 'short' }),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}

function jumpTo(chat, messageId) {
  const target = chat.list.querySelector(`[data-id="${messageId}"]`);
  if (!target) return;
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  target.classList.remove('is-flashing');
  void target.offsetWidth; // restart the highlight animation
  target.classList.add('is-flashing');
}

async function removeMessage(chat, message) {
  if (!(await confirmAction(t('messages.deleteConfirm'), { confirmLabel: t('common.delete') })))
    return;
  try {
    const updated = await deleteMessage(message.id);
    chat.list.querySelector(`[data-id="${message.id}"]`)?.replaceWith(messageBubble(chat, updated));
  } catch (error) {
    chat.error.textContent = errorMessage(error);
    chat.error.hidden = false;
  }
}

function messageBubble(chat, message) {
  const mine = message.sender_id === me.id;
  const content = [];
  const sender = mine ? null : senderOf(message.sender_id, chat.user);
  if (sender)
    content.push(el('span', { className: 'dock-chat__sender', text: sender.display_name }));
  if (message.reply_to) {
    content.push(replyQuote(message.reply_to, me, chat.user, (id) => jumpTo(chat, id)));
  }
  if (message.deleted) {
    content.push(el('span', { text: t('messages.deleted') }));
  } else {
    if (message.attachment) content.push(attachmentView(message.attachment));
    if (message.body)
      content.push(el('span', { className: 'dock-chat__text', text: message.body }));
  }
  const actions = chat.canSend
    ? messageActions({
        mine,
        deleted: message.deleted,
        onReply: () => {
          chat.extras.setReply(message);
          chat.input.focus();
        },
        onDelete: () => void removeMessage(chat, message),
      })
    : null;
  return el(
    'li',
    {
      className: `dock-msg${mine ? ' is-mine' : ''}`,
      attrs: { 'data-id': String(message.id) },
    },
    [
      el(
        'div',
        {
          className: `dock-chat__message${message.deleted ? ' is-deleted' : ''}${
            message.attachment?.is_image && !message.body ? ' is-photo' : ''
          }`,
          attrs: { title: formatTime(message.created_at) },
        },
        content,
      ),
      actions,
    ],
  );
}

function isNearBottom(list) {
  return list.scrollHeight - list.scrollTop - list.clientHeight < 60;
}

function appendMessages(chat, items) {
  const stick = chat.list.childElementCount === 0 || isNearBottom(chat.list);
  let incoming = false;
  for (const message of items) {
    if (message.id <= chat.lastId) continue;
    chat.list.querySelector('.dock-chat__empty')?.remove();
    chat.list.append(messageBubble(chat, message));
    chat.lastId = message.id;
    if (message.sender_id !== me.id) incoming = true;
  }
  if (stick) chat.list.scrollTop = chat.list.scrollHeight;
  return incoming;
}

async function markRead(chat) {
  if (!chat.unread) return;
  chat.unread = false;
  chat.element.classList.remove('has-unread');
  try {
    await markThreadRead(chat.id);
    document.dispatchEvent(new CustomEvent('app:unreadchange'));
  } catch {
    chat.unread = true; // try again on the next poll
  }
}

function setMinimized(chat, minimized) {
  chat.minimized = minimized;
  chat.element.classList.toggle('is-minimized', minimized);
  chat.minimizeButton.replaceChildren(icon(minimized ? 'expand_less' : 'remove', 'icon--sm'));
  chat.minimizeButton.setAttribute('aria-label', t(minimized ? 'dock.expand' : 'dock.minimize'));
  chat.minimizeButton.setAttribute('aria-expanded', String(!minimized));
  if (!minimized) {
    chat.list.scrollTop = chat.list.scrollHeight;
    void markRead(chat);
  }
  saveState();
}

function closeWindow(chat) {
  chat.element.remove();
  windows.delete(chat.id);
  saveState(); // drafts are kept only for open windows, so this one's draft goes too
}

async function send(chat) {
  const text = chat.input.value.trim();
  if ((!text && !chat.extras.hasFile()) || chat.sending) return;
  chat.sending = true;
  chat.sendButton.disabled = true;
  chat.error.hidden = true;
  try {
    const message = await chat.extras.send(chat.id, text);
    chat.input.value = '';
    resizeInput(chat.input);
    appendMessages(chat, [message]);
    chat.list.scrollTop = chat.list.scrollHeight;
    saveState();
  } catch (error) {
    chat.error.textContent = errorMessage(error);
    chat.error.hidden = false;
  } finally {
    chat.sending = false;
    updateSendButton(chat);
    chat.input.focus();
  }
}

function updateSendButton(chat) {
  chat.sendButton.disabled = chat.sending || (!chat.input.value.trim() && !chat.extras.hasFile());
}

function resizeInput(input) {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 96)}px`;
}

function buildWindow(thread, draft) {
  const peer = threadPeer(thread);
  const titleId = `dock-chat-title-${thread.id}`;
  const list = el('ol', {
    className: 'dock-chat__messages',
    attrs: { 'aria-live': 'polite', 'aria-labelledby': titleId, tabindex: '0' },
  });
  const input = el('textarea', {
    className: 'dock-chat__input',
    attrs: {
      rows: '1',
      maxlength: String(MESSAGE_MAX),
      placeholder: t('messages.placeholder'),
      'aria-label': t('dock.writeTo', { name: peer.display_name }),
    },
  });
  input.value = draft || '';
  const sendButton = el(
    'button',
    {
      className: 'icon-button dock-chat__send',
      attrs: { type: 'submit', 'aria-label': t('messages.send'), title: t('messages.send') },
    },
    [icon('send', 'icon--sm')],
  );
  const error = el('p', { className: 'dock-chat__error', attrs: { role: 'alert' } });
  error.hidden = true;
  const minimizeButton = el('button', {
    className: 'icon-button dock-chat__action',
    attrs: { type: 'button' },
  });
  const fullLink = el(
    'a',
    {
      className: 'icon-button dock-chat__action',
      attrs: {
        href: `/messages.html?thread=${encodeURIComponent(thread.id)}`,
        'aria-label': t('dock.openFull'),
        title: t('dock.openFull'),
      },
    },
    [icon('open_in_full', 'icon--sm')],
  );
  const closeButton = el(
    'button',
    {
      className: 'icon-button dock-chat__action',
      attrs: { type: 'button', 'aria-label': t('dock.close'), title: t('dock.close') },
    },
    [icon('close', 'icon--sm')],
  );
  const titleButton = el(
    'button',
    { className: 'dock-chat__title', attrs: { type: 'button', id: titleId } },
    [
      peerAvatar(peer, 'avatar--sm'),
      el('span', { className: 'dock-chat__name', text: peer.display_name }),
      el('span', { className: 'dock-chat__dot', attrs: { 'aria-hidden': 'true' } }),
    ],
  );
  const chatRef = {};
  const extras = createComposerExtras({
    me,
    other: peer,
    onChange: () => chatRef.chat && updateSendButton(chatRef.chat),
    onError: (text) => {
      error.textContent = text;
      error.hidden = false;
    },
  });
  const form = el('form', { className: 'dock-chat__composer', attrs: { novalidate: '' } }, [
    extras.attachButton,
    extras.fileInput,
    input,
    sendButton,
  ]);
  const cannotSend = el('p', { className: 'dock-chat__notice', text: t('messages.cannotSend') });
  const element = el(
    'section',
    { className: 'dock-chat', attrs: { 'aria-labelledby': titleId, 'data-thread': thread.id } },
    [
      el('header', { className: 'dock-chat__header' }, [
        titleButton,
        el('div', { className: 'dock-chat__actions' }, [minimizeButton, fullLink, closeButton]),
      ]),
      el('div', { className: 'dock-chat__body' }, [
        list,
        error,
        thread.can_send ? extras.bar : null,
        thread.can_send ? form : cannotSend,
      ]),
    ],
  );

  const chat = {
    id: thread.id,
    user: peer,
    canSend: thread.can_send,
    element,
    list,
    input,
    sendButton,
    error,
    extras,
    minimizeButton,
    lastId: 0,
    minimized: false,
    unread: thread.unread_count > 0,
    sending: false,
    loaded: false,
  };

  chatRef.chat = chat;

  // Stay at the newest message when a photo above it finishes loading and grows.
  let atBottom = true;
  list.addEventListener('scroll', () => {
    atBottom = isNearBottom(list);
  });
  list.addEventListener(
    'load',
    () => {
      if (atBottom) list.scrollTop = list.scrollHeight;
    },
    true, // load does not bubble, so listen while it travels down
  );

  // Paste or drop a photo or file straight into the chat window.
  input.addEventListener('paste', (event) => {
    if (thread.can_send && extras.takeFile(event.clipboardData)) event.preventDefault();
  });
  element.addEventListener('dragover', (event) => {
    if (thread.can_send && event.dataTransfer?.types.includes('Files')) event.preventDefault();
  });
  element.addEventListener('drop', (event) => {
    if (thread.can_send && extras.takeFile(event.dataTransfer)) {
      event.preventDefault();
      input.focus();
    }
  });
  titleButton.addEventListener('click', () => setMinimized(chat, !chat.minimized));
  minimizeButton.addEventListener('click', () => setMinimized(chat, !chat.minimized));
  closeButton.addEventListener('click', () => closeWindow(chat));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void send(chat);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void send(chat);
    }
  });
  input.addEventListener('input', () => {
    resizeInput(input);
    updateSendButton(chat);
  });
  input.addEventListener('blur', saveState);
  element.addEventListener('focusin', () => void markRead(chat));
  updateSendButton(chat);
  return chat;
}

async function loadHistory(chat) {
  try {
    const data = await listMessages(chat.id);
    if (!data.items.length) {
      chat.list.replaceChildren(
        el('li', { className: 'dock-chat__empty', text: t('messages.sayHi') }),
      );
    }
    appendMessages(chat, data.items);
    chat.loaded = true;
    chat.list.scrollTop = chat.list.scrollHeight;
    if (!chat.minimized) void markRead(chat);
  } catch (error) {
    chat.error.textContent = errorMessage(error);
    chat.error.hidden = false;
  }
}

function addWindow(thread, { minimized, focus = false, draft = '' }) {
  let chat = windows.get(thread.id);
  if (!chat) {
    chat = buildWindow(thread, draft || loadState().drafts[thread.id]);
    windows.set(thread.id, chat);
    windowsEl.prepend(chat.element); // newest next to the Chats button
    void loadHistory(chat);
    // Too many windows for the screen: close the one furthest from the button.
    while (windows.size > maxWindows()) {
      const oldest = windows.values().next().value;
      if (oldest === chat) break;
      closeWindow(oldest);
    }
  } else {
    windowsEl.prepend(chat.element);
  }
  chat.element.classList.toggle('has-unread', chat.unread);
  setMinimized(chat, minimized);
  if (focus) chat.input.focus();
  schedulePoll();
}

async function poll() {
  pollTimer = 0;
  if (!document.hidden) {
    await Promise.all(
      [...windows.values()]
        .filter((chat) => chat.loaded)
        .map(async (chat) => {
          try {
            const data = await listMessages(chat.id, { after: chat.lastId });
            if (appendMessages(chat, data.items)) {
              chat.unread = true;
              if (
                chat.minimized ||
                document.activeElement?.closest('.dock-chat') !== chat.element
              ) {
                chat.element.classList.add('has-unread');
              }
              if (!chat.minimized) void markRead(chat);
            }
          } catch {
            // keep the window; the next poll tries again
          }
        }),
    );
  }
  schedulePoll();
}

function schedulePoll() {
  if (pollTimer || windows.size === 0) return;
  pollTimer = window.setTimeout(poll, POLL_MS);
}

// --- Chats button and conversation list ----------------------------------------------------

function closePanel() {
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  launcher.setAttribute('aria-expanded', 'false');
}

/** Short time for a conversation row: a clock time today, otherwise a date. */
function rowTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  const sameDay = date.toDateString() === new Date().toDateString();
  return dateFormat(
    getLanguage(),
    sameDay
      ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
      : { day: 'numeric', month: 'short' },
  ).format(date);
}

function conversationRow(user, { preview = '', unread = 0, time = '', isNew = false, onOpen }) {
  return el('li', { attrs: { 'data-name': (user.display_name || '').toLowerCase() } }, [
    el(
      'button',
      {
        className: `dock-panel__row${unread ? ' is-unread' : ''}${isNew ? ' is-new' : ''}`,
        attrs: { type: 'button' },
        on: { click: onOpen },
      },
      [
        peerAvatar(user),
        el('span', { className: 'dock-panel__text' }, [
          el('span', { className: 'dock-panel__top' }, [
            el('span', { className: 'dock-panel__name', text: user.display_name }),
            time ? el('span', { className: 'dock-panel__time', text: time }) : null,
          ]),
          el('span', { className: 'dock-panel__bottom' }, [
            preview ? el('span', { className: 'dock-panel__preview', text: preview }) : null,
            unread
              ? el('span', {
                  className: 'dock-panel__badge',
                  text: unread > 99 ? '99+' : String(unread),
                })
              : null,
          ]),
        ]),
      ],
    ),
  ]);
}

async function fillPanel(list) {
  list.replaceChildren(el('li', { className: 'dock-panel__empty', text: t('common.loading') }));
  try {
    const [{ items: threads }, friends] = await Promise.all([listThreads(), listFriends()]);
    const withThread = new Set(
      threads.filter((thread) => !thread.is_group).map((thread) => thread.user.id),
    );
    const rows = threads.map((thread) => {
      const message = thread.last_message;
      let preview = '';
      if (message) {
        const text = messageSummary(message);
        preview = message.sender_id === me.id ? t('messages.youPrefix', { text }) : text;
      }
      return conversationRow(threadPeer(thread), {
        preview,
        unread: thread.unread_count,
        time: rowTime(message?.created_at),
        onOpen: () => void openChat({ threadId: thread.id }),
      });
    });
    const others = friends.friends
      .filter(({ user }) => !withThread.has(user.id))
      .map(({ user }) =>
        conversationRow(user, {
          preview: t('dock.startChat'),
          isNew: true,
          onOpen: () => void openChat({ userId: user.id }),
        }),
      );
    list.replaceChildren(...rows, ...others);
    applyFilter(list);
    if (!rows.length && !others.length) {
      list.replaceChildren(
        el('li', { className: 'dock-panel__empty' }, [
          el('span', { text: t('messages.noFriends') }),
          el('a', { attrs: { href: '/friends.html' }, text: t('dock.findFriends') }),
        ]),
      );
    }
  } catch (error) {
    list.replaceChildren(el('li', { className: 'dock-panel__empty', text: errorMessage(error) }));
  }
}

/** Hide rows whose name does not contain the search text. */
function applyFilter(list) {
  const query = (panel?.querySelector('.dock-panel__search-input')?.value || '')
    .trim()
    .toLowerCase();
  let shown = 0;
  for (const row of list.querySelectorAll('li[data-name]')) {
    const match = !query || row.dataset.name.includes(query);
    row.hidden = !match;
    if (match) shown += 1;
  }
  list.querySelector('.dock-panel__nomatch')?.remove();
  if (query && !shown && list.querySelector('li[data-name]')) {
    list.append(
      el('li', { className: 'dock-panel__empty dock-panel__nomatch', text: t('dock.noMatches') }),
    );
  }
}

function buildLauncher() {
  const list = el('ul', { className: 'dock-panel__list', attrs: { role: 'list' } });
  const search = el('input', {
    className: 'dock-panel__search-input',
    attrs: { type: 'search', placeholder: t('dock.search'), 'aria-label': t('dock.search') },
  });
  search.addEventListener('input', () => applyFilter(list));
  panel = el(
    'section',
    { className: 'dock-panel', attrs: { id: 'dock-panel', 'aria-labelledby': 'dock-panel-title' } },
    [
      el('header', { className: 'dock-panel__header' }, [
        el('h2', { attrs: { id: 'dock-panel-title' }, text: t('dock.title') }),
        el(
          'a',
          {
            className: 'dock-panel__all',
            attrs: { href: '/messages.html', title: t('dock.openMessages') },
          },
          [el('span', { text: t('dock.openMessages') }), icon('open_in_new', 'icon--sm')],
        ),
      ]),
      el('label', { className: 'dock-panel__search' }, [icon('search', 'icon--sm'), search]),
      list,
    ],
  );
  panel.hidden = true;

  launcher = el(
    'button',
    {
      className: 'dock-launcher',
      attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'dock-panel' },
    },
    [
      icon('chat'),
      el('span', { className: 'dock-launcher__label', text: t('dock.title') }),
      el('span', {
        className: 'nav-count dock-launcher__count',
        attrs: { 'data-nav-count': 'messages', hidden: '' },
      }),
    ],
  );
  launcher.addEventListener('click', () => {
    const opening = panel.hidden;
    panel.hidden = !opening;
    launcher.setAttribute('aria-expanded', String(opening));
    if (opening) {
      search.value = '';
      void fillPanel(list);
    }
  });
  document.addEventListener('click', (event) => {
    if (!panel.hidden && !event.target.closest('.dock-launcher-wrap')) closePanel();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) {
      closePanel();
      launcher.focus();
    }
  });
  return el('div', { className: 'dock-launcher-wrap' }, [panel, launcher]);
}

// --- mounting ------------------------------------------------------------------------------

/** Reopen the windows from the previous page, oldest first so they keep their places. */
async function restoreWindows() {
  const { open, drafts } = loadState();
  for (const saved of open.slice(-maxWindows())) {
    try {
      const thread = await getThread(saved.id);
      addWindow(thread, { minimized: Boolean(saved.minimized), draft: drafts[saved.id] });
    } catch {
      // The conversation is gone (unfriended or deleted): drop it quietly.
    }
  }
}

function applyAvailability() {
  root.hidden = !dockMedia.matches;
  document.body.classList.toggle('has-chat-dock', dockMedia.matches);
}

/**
 * Show the dock on this page and reopen the windows that were open before.
 * @param {{ id: string }} user - The signed-in user.
 */
export function mountChatDock(user) {
  const path = window.location.pathname;
  if (root || path === '/messages.html' || path === '/chat.html') return;
  if (!getPreference('chatWindows')) return; // Settings → Notifications: chats open on Messages
  me = user;
  windowsEl = el('div', { className: 'chat-dock__windows' });
  root = el(
    'div',
    { className: 'chat-dock', attrs: { 'aria-label': t('dock.region'), role: 'region' } },
    [windowsEl, buildLauncher()],
  );
  document.body.append(root);
  applyAvailability();
  dockMedia.addEventListener('change', applyAvailability);
  window.addEventListener('pagehide', saveState);

  void restoreWindows();

  document.addEventListener('app:languagechange', () => {
    root.setAttribute('aria-label', t('dock.region'));
    launcher.querySelector('.dock-launcher__label').textContent = t('dock.title');
  });
}
