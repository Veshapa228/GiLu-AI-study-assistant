import { requireAuth } from '../api/auth.js';
import {
  createConversation,
  deleteConversation,
  listConversations,
  listMessages,
  renameConversation,
  streamMessage,
  visualizeMessage,
} from '../api/chat.js';
import { getDocument } from '../api/documents.js';
import { mountAppShell } from '../components/app-shell.js';
import { diagramSlot } from '../components/diagram.js';
import { ATTACHMENT_MAX_BYTES, attachmentView, formatBytes } from '../components/message-parts.js';
import { getLanguage, t } from '../i18n/index.js';
import { el, icon } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';
import { renderMarkdown } from '../utils/markdown.js';
import { confirmAction } from '../components/confirm-dialog.js';
import { getPreference } from '../preferences.js';
import { dateFormat } from '../utils/format.js';

const newChatButton = document.getElementById('new-chat');
const listLoading = document.getElementById('chat-list-loading');
const listError = document.getElementById('chat-list-error');
const listEmpty = document.getElementById('chat-list-empty');
const listEl = document.getElementById('chat-list');
const panelTitle = document.getElementById('chat-panel-title');
const messagesEl = document.getElementById('chat-messages');
const chatError = document.getElementById('chat-error');
const form = document.getElementById('chat-form');
const input = document.getElementById('chat-input');
const sendButton = document.getElementById('chat-send');
const webSearchToggle = document.getElementById('chat-web-search');
if (webSearchToggle) webSearchToggle.checked = getPreference('webSearchDefault');
const followupsEl = document.getElementById('chat-followups');
const simplerButton = document.getElementById('chat-simpler');
const deeperButton = document.getElementById('chat-deeper');
const copyButton = document.getElementById('chat-copy');
const mobileTitle = document.getElementById('chat-mobile-title');
const welcomeEl = document.getElementById('chat-welcome');
const sidebarEl = document.getElementById('chat-sidebar');
const scrimEl = document.getElementById('chat-scrim');
const openListButton = document.getElementById('chat-open-list');
const closeListButton = document.getElementById('chat-close-list');
const fullscreenToggle = document.getElementById('chat-fullscreen-toggle');
const backButton = document.getElementById('chat-back');
const attachButton = document.getElementById('chat-attach');
const fileInput = document.getElementById('chat-file');
const attachmentBar = document.getElementById('chat-attachment');
const phone = window.matchMedia('(max-width: 767px)');
const searchInput = document.getElementById('chat-search');
const searchEmpty = document.getElementById('chat-search-empty');
const tutorToggle = document.getElementById('chat-tutor');
const tutorBanner = document.getElementById('chat-tutor-banner');

// Tutor mode: GiLu guides with questions and hints instead of giving the answer. Remembered
// on this device; a link with ?tutor=1 (from exam prep) turns it on.
const TUTOR_KEY = 'gilu.chatTutor';

function readTutorSetting() {
  try {
    return window.localStorage.getItem(TUTOR_KEY) === '1';
  } catch {
    return false;
  }
}

function showTutorState() {
  const on = Boolean(tutorToggle?.checked);
  if (tutorBanner) tutorBanner.hidden = !on;
  input.dataset.i18nAttr = `placeholder:${on ? 'chat.tutorPlaceholder' : 'chat.inputPlaceholder'}`;
  input.placeholder = t(on ? 'chat.tutorPlaceholder' : 'chat.inputPlaceholder');
}

function setTutor(on) {
  if (!tutorToggle) return;
  tutorToggle.checked = on;
  try {
    window.localStorage.setItem(TUTOR_KEY, on ? '1' : '0');
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  showTutorState();
}

/** @type {Array<{id: string, title: string, scope_type: string, updated_at: string}>} */
let conversations = [];
/** @type {string|null} */
let activeId = null;
let sending = false;
/** @type {string} */
let lastAssistantText = '';

/** The conversation's name, in the panel header and in the phone's top bar. */
function setTitle(text) {
  // A conversation's own name: no longer the page's fixed (translated) title.
  delete panelTitle.dataset.i18n;
  panelTitle.textContent = text;
  if (mobileTitle) {
    delete mobileTitle.dataset.i18n;
    mobileTitle.textContent = text;
  }
}

/** The greeting shows while the conversation has no messages yet. */
function updateWelcome() {
  if (welcomeEl) welcomeEl.hidden = messagesEl.childElementCount > 0;
}

// Phones: the conversation list is a drawer that slides in from the left.
function setListOpen(open) {
  if (!sidebarEl) return;
  sidebarEl.classList.toggle('is-open', open);
  if (scrimEl) scrimEl.hidden = !open;
  openListButton?.setAttribute('aria-expanded', String(open));
  if (open) closeListButton?.focus();
}

// Phones: an open conversation covers the whole screen until Back (the arrow or the phone's
// own back gesture, through a history entry) returns to the chat home. The button at the top
// right switches full screen on and off by hand; switching it off keeps the conversation open.
let fullscreen = false;
// Set when the student left full screen with the button: sending then keeps the smaller view.
let fullscreenDeclined = false;
let keepConversationOnExit = false;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

/** Run a DOM change as a smooth view transition where the browser supports one. */
function withTransition(update) {
  if (typeof document.startViewTransition !== 'function' || reducedMotion.matches) {
    update();
    return;
  }
  document.startViewTransition(update);
}

function renderFullscreenToggle() {
  if (!fullscreenToggle) return;
  const key = fullscreen ? 'chat.exitFullscreen' : 'chat.fullscreen';
  fullscreenToggle.setAttribute('aria-pressed', String(fullscreen));
  fullscreenToggle.dataset.i18nAttr = `aria-label:${key};title:${key}`;
  fullscreenToggle.setAttribute('aria-label', t(key));
  fullscreenToggle.title = t(key);
}

function enterFullscreen() {
  if (fullscreen || !phone.matches) return;
  fullscreen = true;
  withTransition(() => {
    document.body.classList.add('chat-fullscreen');
    renderFullscreenToggle();
  });
  window.history.pushState({ chatOpen: true }, '', window.location.href);
}

function leaveFullscreen() {
  if (!fullscreen) return;
  fullscreen = false;
  const keep = keepConversationOnExit;
  keepConversationOnExit = false;
  withTransition(() => {
    document.body.classList.remove('chat-fullscreen');
    renderFullscreenToggle();
    if (!keep) resetToChatHome();
  });
}

function resetToChatHome() {
  fullscreenDeclined = false;
  if (sending) return;
  activeId = null;
  clearMessages();
  lastAssistantText = '';
  setFollowupsVisible(false);
  showChatError('');
  panelTitle.dataset.i18n = 'chat.readyTitle';
  panelTitle.textContent = t('chat.readyTitle');
  if (mobileTitle) {
    mobileTitle.dataset.i18n = 'chat.title';
    mobileTitle.textContent = t('chat.title');
  }
  renderConversationList();
}

window.addEventListener('popstate', () => leaveFullscreen());

function showChatError(message) {
  chatError.textContent = message;
  chatError.hidden = !message;
}

function showListError(message) {
  listError.textContent = message;
  listError.hidden = !message;
}

// The picture or file waiting to be sent with the next question.
let pendingFile = null;
let pendingPreview = '';

function setPendingFile(file) {
  if (pendingPreview) URL.revokeObjectURL(pendingPreview);
  pendingPreview = '';
  if (file && file.size > ATTACHMENT_MAX_BYTES) {
    showChatError(t('error.reason.attachment_too_large'));
    file = null;
  }
  pendingFile = file;
  if (fileInput) fileInput.value = '';
  if (!attachmentBar) return;
  if (!file) {
    attachmentBar.replaceChildren();
    attachmentBar.hidden = true;
    return;
  }
  if (/^image\/(png|jpeg|gif|webp)$/.test(file.type)) pendingPreview = URL.createObjectURL(file);
  const remove = el(
    'button',
    {
      className: 'composer-extras__clear',
      attrs: { type: 'button', 'aria-label': t('chat.removeFile'), title: t('chat.removeFile') },
      on: { click: () => setPendingFile(null) },
    },
    [icon('close', 'icon--sm')],
  );
  attachmentBar.replaceChildren(
    el('div', { className: 'composer-extras__row' }, [
      pendingPreview
        ? el('img', {
            className: 'composer-extras__thumb',
            attrs: { src: pendingPreview, alt: '' },
          })
        : icon('description', 'icon--sm'),
      el('span', { className: 'composer-extras__text' }, [
        el('strong', { text: file.name }),
        el('span', { text: formatBytes(file.size) }),
      ]),
      remove,
    ]),
  );
  attachmentBar.hidden = false;
}

function setSending(value) {
  sending = value;
  sendButton.disabled = value;
  if (attachButton) attachButton.disabled = value;
  input.disabled = value;
  newChatButton.disabled = value;
  if (webSearchToggle) webSearchToggle.disabled = value;
  if (tutorToggle) tutorToggle.disabled = value;
  if (simplerButton) simplerButton.disabled = value;
  if (deeperButton) deeperButton.disabled = value;
  if (copyButton) copyButton.disabled = value;
}

function setFollowupsVisible(visible) {
  if (followupsEl) followupsEl.hidden = !visible;
}

// ---- Conversation list (like ChatGPT's sidebar): date groups, search, a "⋯" menu per chat ----

/** Which group a chat belongs to, by when it was last used. */
function dateGroup(updatedAt) {
  const date = new Date(updatedAt);
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const days = Math.floor((startOfToday.getTime() - date.getTime()) / 86_400_000) + 1;
  if (date >= startOfToday) return { key: 'today', label: t('chat.group.today') };
  if (days <= 1) return { key: 'yesterday', label: t('chat.group.yesterday') };
  if (days <= 7) return { key: 'week', label: t('chat.group.week') };
  if (days <= 30) return { key: 'month', label: t('chat.group.month') };
  const label = dateFormat(getLanguage(), { month: 'long', year: 'numeric' }).format(date);
  return { key: `m-${date.getFullYear()}-${date.getMonth()}`, label };
}

/** The open "⋯" menu, if any: closed by a click elsewhere or Escape. */
let openMenu = null;

function closeMenu() {
  if (!openMenu) return;
  openMenu.menu.remove();
  openMenu.button.setAttribute('aria-expanded', 'false');
  openMenu.item.classList.remove('has-menu');
  openMenu = null;
}

document.addEventListener('click', (event) => {
  if (openMenu && !openMenu.item.contains(/** @type {Node} */ (event.target))) closeMenu();
});

function startRename(item, conversation) {
  closeMenu();
  const field = el('input', {
    className: 'chat-list__rename',
    attrs: { type: 'text', maxlength: '200', 'aria-label': t('chat.rename') },
  });
  field.value = conversation.title;
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const title = field.value.trim();
    if (save && title && title !== conversation.title) {
      try {
        const updated = await renameConversation(conversation.id, title);
        conversation.title = updated.title;
        if (conversation.id === activeId) setTitle(updated.title);
      } catch (error) {
        showListError(errorMessage(error));
      }
    }
    renderConversationList();
  };
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void finish(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      void finish(false);
    }
  });
  field.addEventListener('blur', () => void finish(true));
  item.replaceChildren(field);
  field.focus();
  field.select();
}

function conversationItem(conversation) {
  const isActive = conversation.id === activeId;
  // Two sibling buttons in one row: a button inside a button is invalid HTML.
  const select = el(
    'button',
    {
      className: 'chat-list__select',
      attrs: {
        type: 'button',
        'aria-current': isActive ? 'page' : 'false',
        title: conversation.title,
      },
      on: {
        click: () => {
          void selectConversation(conversation.id);
        },
      },
    },
    [el('span', { className: 'chat-list__item-title', text: conversation.title })],
  );
  const more = el(
    'button',
    {
      className: 'chat-list__more',
      attrs: {
        type: 'button',
        'aria-label': t('chat.options', { title: conversation.title }),
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
      },
    },
    [icon('more_horiz', 'icon--sm')],
  );
  const item = el('li', { className: `chat-list__item${isActive ? ' is-active' : ''}` }, [
    select,
    more,
  ]);
  more.addEventListener('click', (event) => {
    event.stopPropagation();
    if (openMenu?.item === item) {
      closeMenu();
      return;
    }
    closeMenu();
    const menuItem = (iconName, label, action, danger = false) =>
      el(
        'button',
        {
          className: `chat-menu__item${danger ? ' is-danger' : ''}`,
          attrs: { type: 'button', role: 'menuitem' },
          on: { click: action },
        },
        [icon(iconName, 'icon--sm'), el('span', { text: label })],
      );
    const menu = el('div', { className: 'chat-menu', attrs: { role: 'menu' } }, [
      menuItem('edit', t('chat.rename'), () => startRename(item, conversation)),
      menuItem(
        'delete',
        t('common.delete'),
        () => {
          closeMenu();
          void removeConversation(conversation.id);
        },
        true,
      ),
    ]);
    item.append(menu);
    item.classList.add('has-menu');
    more.setAttribute('aria-expanded', 'true');
    openMenu = { item, menu, button: more };
    // Open upwards when the row is near the bottom of the list.
    const list = listEl.getBoundingClientRect();
    if (item.getBoundingClientRect().bottom + menu.offsetHeight + 8 > list.bottom) {
      menu.classList.add('is-up');
    }
    menu.querySelector('button')?.focus();
  });
  return item;
}

function renderConversationList() {
  closeMenu();
  const query = (searchInput?.value ?? '').trim().toLocaleLowerCase();
  const shown = query
    ? conversations.filter((item) => item.title.toLocaleLowerCase().includes(query))
    : conversations;
  listEmpty.hidden = conversations.length > 0;
  if (searchEmpty) {
    searchEmpty.hidden = !(conversations.length > 0 && query && shown.length === 0);
    searchEmpty.textContent = t('chat.searchNone');
  }
  listEl.hidden = shown.length === 0;
  const groups = [];
  for (const conversation of shown) {
    const group = dateGroup(conversation.updated_at);
    const last = groups[groups.length - 1];
    if (last?.key === group.key) last.items.push(conversation);
    else groups.push({ ...group, items: [conversation] });
  }
  listEl.replaceChildren(
    ...groups.map((group) =>
      el('section', { className: 'chat-list__group' }, [
        el('h3', { className: 'chat-list__heading', text: group.label }),
        el('ul', { className: 'chat-list__items' }, group.items.map(conversationItem)),
      ]),
    ),
  );
}

function sourceList(sources) {
  if (!sources?.length) return null;
  const documentSources = sources.filter((source) => source.source_type !== 'web');
  const webSources = sources.filter((source) => source.source_type === 'web');
  /** @type {HTMLElement[]} */
  const children = [];
  if (documentSources.length) {
    children.push(el('li', { className: 'chat-sources__heading', text: t('chat.sources') }));
    for (const source of documentSources) {
      children.push(
        el('li', {
          className: 'chat-sources__item',
          text: `[${source.rank}] ${source.source_label}`,
        }),
      );
    }
  }
  if (webSources.length) {
    children.push(el('li', { className: 'chat-sources__heading', text: t('chat.webSources') }));
    for (const source of webSources) {
      children.push(
        el('li', { className: 'chat-sources__item' }, [
          el('span', { text: `[${source.rank}] ` }),
          source.url
            ? el('a', {
                text: source.source_label,
                attrs: { href: source.url, target: '_blank', rel: 'noopener noreferrer' },
              })
            : el('span', { text: source.source_label }),
        ]),
      );
    }
  }
  return el('ul', { className: 'chat-sources' }, children);
}

function fillMessageBody(body, role, content) {
  body.replaceChildren();
  if (role === 'assistant') {
    body.classList.add('md-content');
    body.append(renderMarkdown(content));
  } else {
    body.classList.remove('md-content');
    body.textContent = content;
  }
}

/**
 * Add the "Visualize" button (or the saved diagram) under an assistant answer.
 * @param {HTMLElement} bubble
 * @param {string} conversationId
 * @param {string} messageId
 * @param {object|null} [diagram]
 */
function addDiagramSlot(bubble, conversationId, messageId, diagram = null) {
  if (bubble.querySelector('.chat-diagram')) return;
  const slot = diagramSlot({
    diagram,
    load: async () => (await visualizeMessage(conversationId, messageId)).diagram,
    onError: (error) => showChatError(errorMessage(error)),
  });
  bubble.querySelector('.chat-message__body')?.after(slot);
}

function appendMessage({ role, content, sources = [], attachment = null }) {
  const body = el('div', { className: 'chat-message__body' });
  fillMessageBody(body, role, content);
  if (!content && role === 'user') body.hidden = true;
  const bubble = el(
    'article',
    {
      className: `chat-message chat-message--${role}`,
    },
    [
      el('p', { className: 'chat-message__role' }, [
        role === 'assistant'
          ? el('img', {
              className: 'chat-message__avatar',
              attrs: { src: '/assets/logo-mark.png', alt: '', width: '28', height: '28' },
            })
          : null,
        el('span', { text: t(`chat.role.${role}`) }),
      ]),
      attachment
        ? el('div', { className: 'chat-message__file' }, [attachmentView(attachment)])
        : null,
      body,
      sourceList(sources),
    ],
  );
  messagesEl.append(bubble);
  updateWelcome();
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return bubble;
}

function updateAssistantBubble(bubble, content, sources) {
  const body = bubble.querySelector('.chat-message__body');
  if (body) fillMessageBody(body, 'assistant', content);
  const existing = bubble.querySelector('.chat-sources');
  existing?.remove();
  const list = sourceList(sources);
  if (list) bubble.append(list);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

async function loadConversations() {
  showListError('');
  try {
    const data = await listConversations();
    conversations = data.items;
    renderConversationList();
  } catch (error) {
    showListError(errorMessage(error));
  } finally {
    listLoading.hidden = true;
  }
}

function clearMessages() {
  messagesEl.replaceChildren();
  updateWelcome();
}

async function selectConversation(conversationId) {
  if (sending) return;
  setListOpen(false);
  fullscreenDeclined = false;
  enterFullscreen();
  activeId = conversationId;
  renderConversationList();
  showChatError('');
  clearMessages();
  const conversation = conversations.find((item) => item.id === conversationId);
  setTitle(conversation?.title ?? t('chat.readyTitle'));

  try {
    const data = await listMessages(conversationId);
    for (const message of data.items) {
      const bubble = appendMessage({
        role: message.role,
        content: message.content,
        sources: message.sources ?? [],
        attachment: message.attachment ?? null,
      });
      if (message.role === 'assistant') {
        addDiagramSlot(bubble, conversationId, message.id, message.diagram);
      }
    }
  } catch (error) {
    showChatError(errorMessage(error));
  }
}

async function startNewChat() {
  if (sending) return;
  showChatError('');
  try {
    const conversation = await createConversation({ scope_type: 'all' });
    conversations = [conversation, ...conversations.filter((item) => item.id !== conversation.id)];
    renderConversationList();
    activeId = conversation.id;
    clearMessages();
    setTitle(conversation.title);
    fullscreenDeclined = false;
    enterFullscreen();
    input.focus();
    renderConversationList();
  } catch (error) {
    showChatError(errorMessage(error));
  }
}

async function startDocumentChat(documentId) {
  showChatError('');
  try {
    const file = await getDocument(documentId);
    const conversation = await createConversation({
      scope_type: 'document',
      scope_document_id: file.id,
      title: t('chat.aboutDocument', { name: file.original_filename }).slice(0, 200),
    });
    conversations = [conversation, ...conversations.filter((item) => item.id !== conversation.id)];
    activeId = conversation.id;
    clearMessages();
    setTitle(conversation.title);
    renderConversationList();
    if (phone.matches) enterFullscreen();
    input.focus();
  } catch (error) {
    showChatError(errorMessage(error));
  }
}

async function removeConversation(conversationId) {
  if (sending) return;
  if (!(await confirmAction(t('chat.deleteConfirm'), { confirmLabel: t('common.delete') }))) return;
  try {
    await deleteConversation(conversationId);
    conversations = conversations.filter((item) => item.id !== conversationId);
    if (activeId === conversationId) {
      activeId = null;
      clearMessages();
      setTitle(t('chat.readyTitle'));
    }
    renderConversationList();
  } catch (error) {
    showChatError(errorMessage(error));
  }
}

async function ensureConversation() {
  if (activeId) return activeId;
  const conversation = await createConversation({ scope_type: 'all' });
  conversations = [conversation, ...conversations];
  activeId = conversation.id;
  renderConversationList();
  setTitle(conversation.title);
  return activeId;
}

async function handleSubmit(event) {
  event.preventDefault();
  if (sending) return;
  const content = input.value.trim();
  const file = pendingFile;
  if (!content && !file) {
    showChatError(t('chat.emptyMessage'));
    return;
  }
  showChatError('');
  setSending(true);
  if (!fullscreenDeclined) enterFullscreen();

  let conversationId;
  try {
    conversationId = await ensureConversation();
  } catch (error) {
    setSending(false);
    showChatError(errorMessage(error));
    return;
  }

  setFollowupsVisible(false);
  // While sending, a picture is shown from the browser's copy; files as a chip.
  const localAttachment = file
    ? {
        name: file.name,
        size: file.size,
        is_image: Boolean(pendingPreview),
        url: pendingPreview || '#',
      }
    : null;
  if (file) {
    // Keep the preview address alive for the bubble; the next file gets a new one.
    pendingPreview = '';
    setPendingFile(null);
  }
  appendMessage({ role: 'user', content, attachment: localAttachment });
  input.value = '';
  fitInput();
  const assistantBubble = appendMessage({ role: 'assistant', content: '' });
  let answer = '';
  /** @type {import('../api/chat.js').ChatSource[]} */
  let sources = [];

  const useWebSearch = Boolean(webSearchToggle?.checked);
  const useTutor = Boolean(tutorToggle?.checked);

  try {
    await streamMessage(conversationId, content, {
      webSearch: useWebSearch,
      tutor: useTutor,
      file,
      onToken(text) {
        answer += text;
        updateAssistantBubble(assistantBubble, answer, sources);
      },
      onSources(items) {
        sources = items;
        updateAssistantBubble(assistantBubble, answer, sources);
      },
      onDone(payload) {
        if (payload?.truncated && typeof payload.content === 'string') {
          answer = payload.content;
          updateAssistantBubble(assistantBubble, answer, []);
          showChatError(t('chat.truncated'));
        } else if (typeof payload?.content === 'string' && payload.content && !answer) {
          answer = payload.content;
          updateAssistantBubble(assistantBubble, answer, sources);
        }
        lastAssistantText = answer;
        setFollowupsVisible(Boolean(answer));
        if (payload?.message_id && !payload.truncated) {
          addDiagramSlot(assistantBubble, conversationId, payload.message_id);
        }
        void loadConversations().then(() => {
          const current = conversations.find((item) => item.id === conversationId);
          if (current) setTitle(current.title);
          renderConversationList();
        });
      },
      onError(error) {
        showChatError(error.message || t('error.generic'));
        if (!answer) {
          updateAssistantBubble(assistantBubble, t('chat.failedAnswer'), []);
        }
        setFollowupsVisible(false);
      },
    });
  } catch (error) {
    showChatError(errorMessage(error));
    if (!answer) {
      updateAssistantBubble(assistantBubble, t('chat.failedAnswer'), []);
    }
    setFollowupsVisible(false);
  } finally {
    setSending(false);
    input.focus();
  }
}

async function sendPreset(prompt) {
  if (sending) return;
  input.value = prompt;
  form.requestSubmit();
}

openListButton?.addEventListener('click', () => setListOpen(true));
closeListButton?.addEventListener('click', () => {
  setListOpen(false);
  openListButton?.focus();
});
scrimEl?.addEventListener('click', () => setListOpen(false));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && openMenu) {
    const button = openMenu.button;
    closeMenu();
    button.focus();
    return;
  }
  if (event.key === 'Escape' && sidebarEl?.classList.contains('is-open')) {
    setListOpen(false);
    openListButton?.focus();
  }
});
fullscreenToggle?.addEventListener('click', () => {
  if (!fullscreen) {
    fullscreenDeclined = false;
    enterFullscreen();
    return;
  }
  // Leave through history so the entry enterFullscreen() pushed is used up.
  fullscreenDeclined = true;
  keepConversationOnExit = true;
  window.history.back();
});
attachButton?.addEventListener('click', () => fileInput?.click());
fileInput?.addEventListener('change', () => setPendingFile(fileInput.files?.[0] ?? null));
// Pasting a screenshot attaches it.
input.addEventListener('paste', (event) => {
  const pasted = event.clipboardData?.files?.[0];
  if (!pasted || sending) return;
  event.preventDefault();
  setPendingFile(pasted);
});
backButton?.addEventListener('click', () => {
  if (fullscreen) window.history.back();
});
newChatButton.addEventListener('click', () => {
  setListOpen(false);
  setFollowupsVisible(false);
  lastAssistantText = '';
  void startNewChat();
});
searchInput?.addEventListener('input', () => renderConversationList());
tutorToggle?.addEventListener('change', () => setTutor(tutorToggle.checked));
simplerButton?.addEventListener('click', () => {
  void sendPreset(t('chat.explainSimpler'));
});
deeperButton?.addEventListener('click', () => {
  void sendPreset(t('chat.goDeeper'));
});
copyButton?.addEventListener('click', async () => {
  if (!lastAssistantText) return;
  try {
    await navigator.clipboard.writeText(lastAssistantText);
    copyButton.textContent = t('chat.copied');
    window.setTimeout(() => {
      copyButton.textContent = t('chat.copyAnswer');
    }, 1500);
  } catch {
    showChatError(t('error.generic'));
  }
});
// Messages are drawn from code (labels, Visualize, sources), so redraw them in the new language.
document.addEventListener('app:languagechange', () => {
  renderConversationList();
  showTutorState();
  if (activeId && !sending) void selectConversation(activeId);
});
form.addEventListener('submit', (event) => {
  void handleSubmit(event);
});
// The box grows with the question up to a few lines, then scrolls (style set from JS: CSP).
const INPUT_MAX_HEIGHT = 160;
function fitInput() {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight + 2, INPUT_MAX_HEIGHT)}px`;
}
input.addEventListener('input', fitInput);
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    form.requestSubmit();
  }
});

// ?tutor=1&ask=… (from exam prep): tutor mode on and the question ready in a new chat.
const params = new URLSearchParams(window.location.search);
const askParam = (params.get('ask') ?? '').slice(0, 2000);
// ?document=… (from a subject's document list): a new chat that answers only from that file.
const documentParam = params.get('document');
if (params.get('tutor') === '1') setTutor(true);
else if (tutorToggle) setTutor(readTutorSetting());
if (params.has('tutor') || params.has('ask') || documentParam) {
  window.history.replaceState(null, '', '/chat.html');
}

const user = await requireAuth();
mountAppShell({ activeNav: 'chat', titleKey: 'chat.documentTitle', user });
await loadConversations();
if (documentParam) {
  await startDocumentChat(documentParam);
} else if (askParam) {
  // A new conversation for the question; the student reads it and presses Send.
  input.value = askParam;
  fitInput();
  if (phone.matches) enterFullscreen();
  input.focus();
} else if (conversations.length > 0 && !phone.matches) {
  // Desktop opens the latest conversation; phones start on the chat home (greeting and list).
  await selectConversation(conversations[0].id);
} else if (!phone.matches) {
  input.focus();
}
