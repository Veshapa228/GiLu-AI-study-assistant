import { requireAuth } from '../api/auth.js';
import {
  createNote,
  deleteNote,
  getNote,
  listNotes,
  notePdfUrl,
  translateNote,
} from '../api/study.js';
import { mountAppShell } from '../components/app-shell.js';
import { createGenerateDialog, openFromLink } from '../components/generate-dialog.js';
import { shareButton } from '../components/share-dialog.js';
import { LANGUAGES, t } from '../i18n/index.js';
import { el, emptyState, icon, setBusy } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';
import { renderMarkdown } from '../utils/markdown.js';
import { confirmAction } from '../components/confirm-dialog.js';

const listEl = document.getElementById('notes-list');
const errorEl = document.getElementById('notes-error');
const generateButton = document.getElementById('generate-note');

// Notes longer than this start collapsed, with a "Show more" toggle.
const COLLAPSE_AFTER_CHARS = 700;

const generator = createGenerateDialog({
  kind: 'note',
  onGenerate: async ({ subjectId, documentId, language }) => {
    await createNote(subjectId, documentId, language);
    await load();
  },
});

function showError(message) {
  errorEl.textContent = message;
  errorEl.hidden = !message;
}

// Translations fetched in this visit, by note id then language, and which one is shown.
const translations = new Map();
const shownLanguage = new Map();

/**
 * "Translate" button with a small menu: each language, and back to the original.
 * @param {object} note
 * @param {(language: string|null) => Promise<void>} show
 */
function translateMenu(note, show) {
  const menuId = `note-translate-${note.id}`;
  const button = el(
    'button',
    {
      className: 'button button--secondary button--sm',
      attrs: {
        type: 'button',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        'aria-controls': menuId,
      },
    },
    [icon('translate', 'icon--sm'), el('span', { text: t('notes.translate') })],
  );
  const menu = el('div', {
    className: 'note-translate__menu',
    attrs: { id: menuId, role: 'menu' },
  });
  menu.hidden = true;
  const close = () => {
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  };
  const choose = async (language) => {
    close();
    setBusy(button, true);
    try {
      await show(language);
    } finally {
      setBusy(button, false);
    }
  };
  const fill = () => {
    const current = shownLanguage.get(note.id) ?? null;
    const items = LANGUAGES.map(({ code, name }) =>
      el('button', {
        className: `note-translate__item${current === code ? ' is-current' : ''}`,
        attrs: { type: 'button', role: 'menuitem', lang: code },
        text: name,
        on: { click: () => void choose(code) },
      }),
    );
    if (current) {
      items.push(
        el('button', {
          className: 'note-translate__item note-translate__item--original',
          attrs: { type: 'button', role: 'menuitem' },
          text: t('notes.showOriginal'),
          on: { click: () => void choose(null) },
        }),
      );
    }
    menu.replaceChildren(...items);
  };
  button.addEventListener('click', () => {
    if (!menu.hidden) return close();
    fill();
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    menu.querySelector('button')?.focus();
  });
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      close();
      button.focus();
    }
  });
  document.addEventListener('click', (event) => {
    if (!menu.hidden && !wrapper.contains(event.target)) close();
  });
  const wrapper = el('div', { className: 'note-translate' }, [button, menu]);
  return wrapper;
}

function noteCard(note, expanded) {
  const body = el('div', { className: 'study-card__body md-content' });
  const status = el('p', { className: 'note-translate__status text-body-sm text-muted' });
  status.hidden = true;
  const titleEl = el('h2', { className: 'study-card__title', text: note.title });
  const drawBody = () => {
    const language = shownLanguage.get(note.id) ?? null;
    const content = language ? translations.get(note.id)?.get(language) : null;
    // A translation starts with the translated title: show it as the card's title instead.
    const heading = content?.match(/^\s*#\s+(.+)\n?/);
    titleEl.textContent = heading ? heading[1].trim() : note.title;
    const markdown = heading ? content.slice(heading[0].length) : (content ?? note.content);
    body.replaceChildren(renderMarkdown(markdown, { skipTitle: note.title }));
    if (content) {
      body.setAttribute('lang', language);
      status.textContent = t('notes.translatedTo', {
        language: LANGUAGES.find((item) => item.code === language)?.name ?? language,
      });
      status.hidden = false;
    } else {
      body.removeAttribute('lang');
      status.hidden = true;
    }
  };
  drawBody();
  const showLanguage = async (language) => {
    showError('');
    if (language && !translations.get(note.id)?.has(language)) {
      status.textContent = t('notes.translating');
      status.hidden = false;
      try {
        const result = await translateNote(note.id, language);
        if (!translations.has(note.id)) translations.set(note.id, new Map());
        translations.get(note.id).set(language, result.content);
      } catch (error) {
        status.hidden = true;
        showError(errorMessage(error));
        drawBody();
        return;
      }
    }
    if (language) shownLanguage.set(note.id, language);
    else shownLanguage.delete(note.id);
    drawBody();
  };
  const actions = [translateMenu(note, showLanguage)];
  if (note.content.length > COLLAPSE_AFTER_CHARS) {
    const bodyId = `note-body-${note.id}`;
    body.id = bodyId;
    const toggle = el('button', {
      className: 'button button--secondary button--sm',
      attrs: { type: 'button', 'aria-controls': bodyId },
    });
    const setExpanded = (open) => {
      body.classList.toggle('study-card__body--collapsed', !open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = t(open ? 'notes.showLess' : 'notes.showMore');
    };
    toggle.addEventListener('click', () =>
      setExpanded(body.classList.contains('study-card__body--collapsed')),
    );
    setExpanded(expanded);
    actions.push(toggle);
  }
  actions.push(
    el(
      'a',
      {
        className: 'button button--secondary button--sm',
        attrs: { href: notePdfUrl(note.id), download: '', title: t('notes.downloadPdfHint') },
      },
      [icon('picture_as_pdf', 'icon--sm'), el('span', { text: t('notes.downloadPdf') })],
    ),
  );
  const linkBadge = el('span', { className: 'note-link-badge' }, [
    icon('public', 'icon--sm'),
    el('span', { text: t('notes.publicLinkOn') }),
  ]);
  linkBadge.hidden = !note.share_token;
  actions.push(
    shareButton({
      itemType: 'note',
      itemId: note.id,
      title: note.title,
      shareToken: note.share_token ?? null,
      onLinkChange: (token) => {
        note.share_token = token;
        linkBadge.hidden = !token;
      },
    }),
  );
  actions.push(
    el(
      'button',
      {
        className: 'button button--secondary button--sm',
        attrs: { type: 'button' },
        on: {
          click: async () => {
            if (
              !(await confirmAction(t('notes.deleteConfirm'), { confirmLabel: t('common.delete') }))
            )
              return;
            try {
              await deleteNote(note.id);
              await load();
            } catch (error) {
              showError(errorMessage(error));
            }
          },
        },
      },
      [t('notes.delete')],
    ),
  );
  return el('article', { className: 'study-card' }, [
    el('div', { className: 'note-card__head' }, [titleEl, linkBadge]),
    status,
    body,
    el('div', { className: 'study-card__actions' }, actions),
  ]);
}

function renderNotes(items, expandedId = null) {
  if (!items.length) {
    listEl.replaceChildren(
      emptyState({
        title: t('notes.emptyTitle'),
        text: t('notes.empty'),
        action: el(
          'button',
          {
            className: 'button button--primary',
            attrs: { type: 'button' },
            on: { click: () => void generator.open() },
          },
          [t('notes.generate')],
        ),
      }),
    );
    return;
  }
  listEl.replaceChildren(...items.map((note) => noteCard(note, note.id === expandedId)));
}

async function load() {
  showError('');
  const data = await listNotes();
  const deepLinkId = new URLSearchParams(window.location.search).get('id');
  let items = data.items;
  if (deepLinkId) {
    try {
      const note = await getNote(deepLinkId);
      items = [note, ...data.items.filter((item) => item.id !== note.id)];
    } catch {
      // Keep the full list if the deep link is missing or inaccessible.
    }
  }
  renderNotes(items, deepLinkId);
}

generateButton.addEventListener('click', () => void generator.open());

// Notes are drawn from code, so their buttons are redrawn in the new language.
document.addEventListener('app:languagechange', () => {
  void load().catch((error) => showError(errorMessage(error)));
});

const user = await requireAuth();
mountAppShell({ activeNav: 'notes', titleKey: 'notes.documentTitle', user });
try {
  await load();
  openFromLink(generator);
} catch (error) {
  showError(errorMessage(error));
}
