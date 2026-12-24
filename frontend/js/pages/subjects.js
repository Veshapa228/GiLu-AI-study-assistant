import { requireAuth } from '../api/auth.js';
import { createSubject, listSubjects } from '../api/documents.js';
import { mountAppShell } from '../components/app-shell.js';
import { birdScene } from '../components/bird.js';
import { t } from '../i18n/index.js';
import { el, icon } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';

const createButton = document.getElementById('create-subject');
const emptyCreate = document.getElementById('empty-create');
const createDialog = document.getElementById('create-dialog');
const createCancel = document.getElementById('create-cancel');
const form = document.getElementById('subject-form');
const nameInput = document.getElementById('subject-name');
const descriptionInput = document.getElementById('subject-description');
const formError = document.getElementById('subject-form-error');
const loadingEl = document.getElementById('subjects-loading');
const listError = document.getElementById('subjects-error');
const emptyEl = document.getElementById('subjects-empty');
emptyEl.prepend(birdScene('empty'));
const gridEl = document.getElementById('subjects-grid');

/** @type {Array<{id: string, name: string, description: string|null, document_count: number}>} */
let subjects = [];

function showFormError(message) {
  formError.textContent = message;
  formError.hidden = !message;
}

function openCreateDialog() {
  form.reset();
  showFormError('');
  createDialog.showModal();
  nameInput.focus();
}

function subjectCard(subject) {
  const href = `/subject.html?id=${encodeURIComponent(subject.id)}`;
  const countText = t(
    subject.document_count === 1 ? 'subjects.documentCountOne' : 'subjects.documentCount',
    { count: subject.document_count },
  );
  const children = [
    el('div', { className: 'subject-card__body' }, [
      el('h2', { className: 'subject-card__title', text: subject.name }),
      subject.description
        ? el('p', {
            className: 'text-body-sm text-muted subject-card__description',
            text: subject.description,
          })
        : null,
      el('p', { className: 'text-body-sm text-muted tabular-nums', text: countText }),
    ]),
    el('div', { className: 'subject-card__footer' }, [
      el('span', { className: 'subject-card__open' }, [
        el('span', { text: t('subjects.openSubject') }),
        icon('arrow_forward', 'icon--sm'),
      ]),
    ]),
  ];
  return el('a', { className: 'subject-card', attrs: { href } }, children);
}

function renderSubjects() {
  emptyEl.hidden = subjects.length > 0;
  gridEl.hidden = subjects.length === 0;
  gridEl.replaceChildren(...subjects.map(subjectCard));
}

async function loadSubjects() {
  listError.hidden = true;
  try {
    subjects = (await listSubjects()).items;
    renderSubjects();
  } catch (error) {
    listError.textContent = errorMessage(error);
    listError.hidden = false;
  } finally {
    loadingEl.hidden = true;
  }
}

createButton.addEventListener('click', openCreateDialog);
emptyCreate.addEventListener('click', openCreateDialog);
createCancel.addEventListener('click', () => createDialog.close());

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = nameInput.value.trim();
  if (!name) {
    showFormError(t('subjects.nameRequired'));
    nameInput.focus();
    return;
  }
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  showFormError('');
  try {
    const description = descriptionInput.value.trim();
    const subject = await createSubject(name, description || null);
    window.location.assign(`/subject.html?id=${encodeURIComponent(subject.id)}`);
  } catch (error) {
    showFormError(error.code === 'CONFLICT' ? t('subjects.duplicateName') : errorMessage(error));
    submit.disabled = false;
  }
});

document.addEventListener('app:languagechange', renderSubjects);

async function init() {
  const user = await requireAuth();
  mountAppShell({ activeNav: 'subjects', titleKey: 'subjects.documentTitle', user });
  await loadSubjects();
}

init();
