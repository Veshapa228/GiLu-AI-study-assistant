// A note someone shared with a public link (shared-note.html?t=...). Anyone with the link can
// read it and download it as a PDF, without an account.

import { getSharedNote, sharedNotePdfUrl } from '../api/study.js';
import { mountAuthShell } from '../components/auth-shell.js';
import { detectLanguage, getLanguage, setLanguage, t } from '../i18n/index.js';
import { el, icon } from '../utils/dom.js';
import { dateFormat } from '../utils/format.js';
import { renderMarkdown } from '../utils/markdown.js';

setLanguage(detectLanguage());
mountAuthShell({ titleKey: 'sharedNote.documentTitle' });

const card = document.getElementById('shared-note');
const cta = document.getElementById('shared-note-cta');
const token = new URLSearchParams(window.location.search).get('t') ?? '';

let note = null;
let failed = false;

function formatDate(value) {
  return dateFormat(getLanguage() === 'ka' ? 'ka' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(value));
}

function renderMissing() {
  document.title = t('sharedNote.documentTitle');
  card.replaceChildren(
    el('div', { className: 'shared-note__missing' }, [
      el('img', {
        className: 'shared-note__missing-bird',
        attrs: { src: '/assets/logo-mark.png', alt: '', width: '72', height: '72' },
      }),
      el('h1', { text: t('sharedNote.missingTitle') }),
      el('p', { className: 'text-muted', text: t('sharedNote.missingText') }),
      el('a', {
        className: 'button button--primary',
        attrs: { href: '/' },
        text: t('sharedNote.goHome'),
      }),
    ]),
  );
}

function renderNote() {
  document.title = `${note.title} — GiLu`;
  const meta = [
    el('span', { className: 'shared-note__meta-item' }, [
      icon('person', 'icon--sm'),
      el('span', { text: note.author }),
    ]),
  ];
  if (note.subject_name) {
    meta.push(
      el('span', { className: 'shared-note__meta-item' }, [
        icon('menu_book', 'icon--sm'),
        el('span', { text: note.subject_name }),
      ]),
    );
  }
  meta.push(
    el('span', { className: 'shared-note__meta-item' }, [
      icon('calendar_today', 'icon--sm'),
      el('span', { text: formatDate(note.updated_at) }),
    ]),
  );
  card.replaceChildren(
    el('header', { className: 'shared-note__header' }, [
      el('span', { className: 'shared-note__eyebrow' }, [
        icon('description', 'icon--sm'),
        el('span', { text: t('sharedNote.eyebrow') }),
      ]),
      el('h1', { className: 'shared-note__title', text: note.title }),
      el('div', { className: 'shared-note__meta' }, meta),
      el('div', { className: 'shared-note__actions' }, [
        el(
          'a',
          {
            className: 'button button--primary',
            attrs: { href: sharedNotePdfUrl(token, getLanguage()), download: '' },
          },
          [icon('picture_as_pdf', 'icon--sm'), el('span', { text: t('notes.downloadPdf') })],
        ),
        el(
          'button',
          {
            className: 'button button--secondary',
            attrs: { type: 'button' },
            on: { click: () => window.print() },
          },
          [icon('print', 'icon--sm'), el('span', { text: t('sharedNote.print') })],
        ),
      ]),
    ]),
    el('div', { className: 'shared-note__body md-content' }, [
      renderMarkdown(note.content, { skipTitle: note.title }),
    ]),
  );
  cta.replaceChildren(
    el('img', {
      className: 'shared-note-cta__bird',
      attrs: { src: '/assets/logo-mark.png', alt: '', width: '56', height: '56' },
    }),
    el('div', { className: 'shared-note-cta__text' }, [
      el('h2', { text: t('sharedNote.ctaTitle') }),
      el('p', { text: t('sharedNote.ctaText') }),
    ]),
    el('a', {
      className: 'button button--primary',
      attrs: { href: '/register.html' },
      text: t('sharedNote.ctaButton'),
    }),
  );
  cta.hidden = false;
}

function render() {
  card.removeAttribute('aria-busy');
  if (failed || !note) renderMissing();
  else renderNote();
}

try {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw new Error('bad link');
  note = await getSharedNote(token);
} catch {
  failed = true;
}
render();
document.addEventListener('app:languagechange', render);
