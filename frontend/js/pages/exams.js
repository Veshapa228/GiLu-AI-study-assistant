// Exam prep: a countdown card per exam; an exam's page has today's plan, timed mock exams,
// the score history and the topics answered wrong most often.

import { requireAuth } from '../api/auth.js';
import { listSubjects } from '../api/documents.js';
import {
  createExam,
  createMockExam,
  deleteExam,
  getExam,
  listExams,
  updateExam,
} from '../api/exams.js';
import { mountAppShell } from '../components/app-shell.js';
import { confirmAction } from '../components/confirm-dialog.js';
import { mountNationalExams } from '../components/national-exams.js';
import { getLanguage, t } from '../i18n/index.js';
import { el, icon, setBusy } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';
import { formatDate } from '../utils/format.js';

const listEl = document.getElementById('exams-list');
const detailEl = document.getElementById('exam-detail');
const ownEl = document.getElementById('own-exams');
const errorEl = document.getElementById('exams-error');
const addButton = document.getElementById('add-exam');
const nationalEl = document.getElementById('national-exams');

const MOCK_SIZES = [10, 15, 20];
// Common subjects of the Georgian national exams, offered as suggestions for the name.
const SUGGESTION_KEYS = [
  'georgian',
  'math',
  'english',
  'history',
  'biology',
  'chemistry',
  'physics',
  'geography',
  'skills',
];

let openExamId = null;

function showError(message) {
  errorEl.textContent = message;
  errorEl.hidden = !message;
}

/** "Exam date" as the student's calendar day (the API sends YYYY-MM-DD). */
function examDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  return formatDate(new Date(year, month - 1, day), getLanguage());
}

function daysLabel(days) {
  if (days < 0) return t('exams.over');
  if (days === 0) return t('exams.today');
  return t(days === 1 ? 'exams.dayLeft' : 'exams.daysLeft', { count: days });
}

function urgency(days) {
  if (days < 0) return 'over';
  if (days <= 7) return 'soon';
  if (days <= 30) return 'near';
  return 'far';
}

// --- List -------------------------------------------------------------------

function examCard(exam) {
  return el(
    'a',
    {
      className: `exam-card exam-card--${urgency(exam.days_left)}`,
      attrs: { href: `/exams.html?id=${encodeURIComponent(exam.id)}` },
      on: {
        click: (event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          void openExam(exam.id, { push: true });
        },
      },
    },
    [
      el('div', { className: 'exam-card__count' }, [
        el('strong', { text: exam.days_left >= 0 ? String(exam.days_left) : '✓' }),
        el('span', { text: exam.days_left >= 0 ? t('exams.daysShort') : t('exams.done') }),
      ]),
      el('div', { className: 'exam-card__body' }, [
        el('h2', { className: 'exam-card__title', text: exam.title }),
        el('p', { className: 'exam-card__meta' }, [
          icon('calendar_today', 'icon--sm'),
          el('span', { text: examDate(exam.exam_date) }),
          el('span', { className: 'exam-card__dot', text: '·' }),
          el('span', { text: exam.subject_name }),
        ]),
        el('p', { className: 'exam-card__stats' }, [
          el('span', { text: t('exams.mockCount', { count: exam.mock_count }) }),
          exam.last_score_percent !== null
            ? el('span', {
                className: 'exam-card__score',
                text: t('exams.lastScore', { percent: exam.last_score_percent }),
              })
            : null,
        ]),
      ]),
      icon('chevron_right', 'exam-card__chevron'),
    ],
  );
}

async function loadList() {
  const data = await listExams();
  if (!data.items.length) {
    listEl.replaceChildren(el('p', { className: 'text-muted', text: t('exams.emptyText') }));
    return;
  }
  listEl.replaceChildren(...data.items.map(examCard));
}

// --- One exam ----------------------------------------------------------------

function section(titleKey, children, extraClass = '') {
  return el('section', { className: `card exam-section ${extraClass}`.trim() }, [
    el('h2', { className: 'exam-section__title', text: t(titleKey) }),
    ...children,
  ]);
}

function chatLink(topic) {
  const ask = t('exams.askAbout', { topic });
  return `/chat.html?tutor=1&ask=${encodeURIComponent(ask)}`;
}

function planItem(item, exam, startMock) {
  const parts = {
    mock_exam: {
      iconName: 'timer',
      text: t('exams.plan.mock'),
      action: el(
        'button',
        {
          className: 'button button--primary button--sm',
          attrs: { type: 'button' },
          on: { click: (event) => void startMock(10, event.currentTarget) },
        },
        [t('exams.startShort')],
      ),
    },
    weak_topic: {
      iconName: 'school',
      text: t('exams.plan.weak', { topic: item.topic ?? '' }),
      action: el(
        'a',
        {
          className: 'button button--secondary button--sm',
          attrs: { href: chatLink(item.topic ?? '') },
        },
        [t('exams.withTutor')],
      ),
    },
    flashcards: {
      iconName: 'style',
      text: t('exams.plan.cards', { count: item.count ?? 0 }),
      action: el(
        'a',
        { className: 'button button--secondary button--sm', attrs: { href: '/flashcards.html' } },
        [t('exams.open')],
      ),
    },
    add_material: {
      iconName: 'upload_file',
      text: t('exams.plan.material'),
      action: el(
        'a',
        {
          className: 'button button--secondary button--sm',
          attrs: { href: `/subject.html?id=${encodeURIComponent(exam.subject_id)}` },
        },
        [t('exams.open')],
      ),
    },
    rest: { iconName: 'dark_mode', text: t('exams.plan.rest') },
    on_track: { iconName: 'check_circle', text: t('exams.plan.onTrack') },
    exam_today: { iconName: 'local_fire_department', text: t('exams.plan.today') },
    exam_over: { iconName: 'emoji_events', text: t('exams.plan.over') },
  }[item.kind];
  if (!parts) return null;
  return el('li', { className: 'exam-plan__item' }, [
    el('span', { className: 'exam-plan__icon', attrs: { 'aria-hidden': 'true' } }, [
      icon(parts.iconName),
    ]),
    el('span', { className: 'exam-plan__text', text: parts.text }),
    parts.action ?? null,
  ]);
}

function historyChart(history) {
  if (!history.length) {
    return el('p', { className: 'text-body-sm text-muted', text: t('exams.noHistory') });
  }
  const recent = history.slice(-12);
  return el(
    'div',
    { className: 'exam-chart', attrs: { role: 'img', 'aria-label': t('exams.chartLabel') } },
    recent.map((point) =>
      el('div', { className: 'exam-chart__col', attrs: { title: `${point.percent}%` } }, [
        el('span', { className: 'exam-chart__value', text: `${point.percent}%` }),
        el('span', {
          className: `exam-chart__bar${point.percent >= 80 ? ' is-great' : point.percent >= 50 ? ' is-good' : ''}`,
          style: { height: `${Math.max(4, point.percent)}%` },
        }),
      ]),
    ),
  );
}

function mockRow(mock) {
  return el('li', { className: 'exam-mock' }, [
    el('span', { className: 'exam-mock__icon', attrs: { 'aria-hidden': 'true' } }, [icon('timer')]),
    el('span', { className: 'exam-mock__text' }, [
      el('strong', {
        text: t('exams.mockLine', {
          count: mock.question_count,
          minutes: mock.time_limit_minutes ?? 0,
        }),
      }),
      el('span', {
        text:
          mock.best_score_percent !== null
            ? t('exams.bestScore', { percent: mock.best_score_percent })
            : t('exams.notTaken'),
      }),
    ]),
    el(
      'a',
      {
        className: 'button button--secondary button--sm',
        attrs: { href: `/quizzes.html?id=${encodeURIComponent(mock.quiz_id)}` },
      },
      [mock.attempts ? t('exams.retake') : t('exams.take')],
    ),
  ]);
}

async function openExam(examId, { push = false } = {}) {
  showError('');
  const exam = await getExam(examId);
  openExamId = exam.id;
  if (push) window.history.pushState(null, '', `/exams.html?id=${encodeURIComponent(exam.id)}`);

  const status = el('p', { className: 'exam-start__status', attrs: { role: 'status' } });
  const startMock = async (count, button) => {
    showError('');
    for (const item of detailEl.querySelectorAll('.exam-start__size, .exam-plan .button')) {
      item.disabled = true;
    }
    setBusy(button, true);
    status.textContent = t('exams.making');
    try {
      const mock = await createMockExam(exam.id, count, getLanguage());
      window.location.assign(`/quizzes.html?id=${encodeURIComponent(mock.quiz_id)}`);
    } catch (error) {
      showError(errorMessage(error));
      status.textContent = '';
      setBusy(button, false);
      for (const item of detailEl.querySelectorAll('.exam-start__size, .exam-plan .button')) {
        item.disabled = false;
      }
    }
  };

  const back = el(
    'button',
    {
      className: 'icon-button exam-detail__back',
      attrs: { type: 'button', 'aria-label': t('exams.back') },
      on: { click: () => closeExam({ push: true }) },
    },
    [icon('arrow_back')],
  );

  const hero = el('section', { className: `exam-hero exam-hero--${urgency(exam.days_left)}` }, [
    el('div', { className: 'exam-hero__count' }, [
      el('strong', { text: exam.days_left >= 0 ? String(exam.days_left) : '✓' }),
      el('span', { text: exam.days_left >= 0 ? t('exams.daysShort') : t('exams.done') }),
    ]),
    el('div', { className: 'exam-hero__body' }, [
      el('h1', { className: 'exam-hero__title', text: exam.title }),
      el('p', {
        className: 'exam-hero__meta',
        text: `${examDate(exam.exam_date)} · ${exam.subject_name}`,
      }),
      el('p', { className: 'exam-hero__label', text: daysLabel(exam.days_left) }),
      exam.topics ? el('p', { className: 'exam-hero__topics', text: exam.topics }) : null,
    ]),
    el('div', { className: 'exam-hero__actions' }, [
      el(
        'button',
        {
          className: 'icon-button',
          attrs: { type: 'button', 'aria-label': t('exams.edit'), title: t('exams.edit') },
          on: { click: () => void examDialog.open(exam) },
        },
        [icon('edit')],
      ),
      el(
        'button',
        {
          className: 'icon-button',
          attrs: { type: 'button', 'aria-label': t('exams.delete'), title: t('exams.delete') },
          on: {
            click: async () => {
              if (
                !(await confirmAction(t('exams.deleteConfirm'), {
                  confirmLabel: t('common.delete'),
                }))
              )
                return;
              try {
                await deleteExam(exam.id);
                closeExam({ push: true });
              } catch (error) {
                showError(errorMessage(error));
              }
            },
          },
        },
        [icon('delete')],
      ),
    ]),
  ]);

  const plan = section('exams.planTitle', [
    el(
      'ul',
      { className: 'exam-plan' },
      exam.plan.map((item) => planItem(item, exam, startMock)).filter(Boolean),
    ),
  ]);

  const sizes = MOCK_SIZES.map((count) =>
    el(
      'button',
      {
        className: 'exam-start__size',
        attrs: { type: 'button' },
        on: { click: (event) => void startMock(count, event.currentTarget) },
      },
      [
        el('strong', { text: t('exams.questions', { count }) }),
        el('span', { text: t('exams.minutes', { count: Math.ceil(count * 1.5) }) }),
      ],
    ),
  );
  const mocks = section('exams.mocksTitle', [
    el('p', {
      className: 'text-body-sm text-muted',
      text: t(exam.has_documents ? 'exams.mocksHint' : 'exams.mocksHintTopic'),
    }),
    el('div', { className: 'exam-start' }, sizes),
    status,
    exam.mocks.length ? el('ul', { className: 'exam-mocks' }, exam.mocks.map(mockRow)) : null,
  ]);

  const progress = section('exams.historyTitle', [historyChart(exam.history)]);
  const weak = section('exams.weakTitle', [
    exam.weak_topics.length
      ? el(
          'div',
          { className: 'exam-weak' },
          exam.weak_topics.map((item) =>
            el('a', { className: 'exam-weak__chip', attrs: { href: chatLink(item.topic) } }, [
              el('span', { text: item.topic }),
              el('span', { className: 'exam-weak__count', text: `×${item.wrong_count}` }),
            ]),
          ),
        )
      : el('p', { className: 'text-body-sm text-muted', text: t('exams.noWeak') }),
  ]);

  detailEl.replaceChildren(
    el('div', { className: 'exam-detail__top' }, [back]),
    hero,
    el('div', { className: 'exam-detail__grid' }, [plan, mocks, progress, weak]),
  );
  ownEl.hidden = true;
  nationalEl.hidden = true;
  detailEl.hidden = false;
  window.scrollTo({ top: 0 });
}

function closeExam({ push = false } = {}) {
  openExamId = null;
  detailEl.hidden = true;
  detailEl.replaceChildren();
  ownEl.hidden = false;
  nationalEl.hidden = false;
  if (push) window.history.pushState(null, '', '/exams.html');
  void loadList().catch((error) => showError(errorMessage(error)));
}

// --- Add / edit dialog ---------------------------------------------------------

function createExamDialog() {
  let editing = null;
  let busy = false;
  const title = el('h2', { attrs: { id: 'exam-dialog-title' } });
  const subjectLabel = el('label', { attrs: { for: 'exam-subject' } });
  const subjectSelect = el('select', { attrs: { id: 'exam-subject', required: '' } });
  const subjectField = el('div', { className: 'form-field' }, [subjectLabel, subjectSelect]);
  const nameLabel = el('label', { attrs: { for: 'exam-name' } });
  const suggestions = el('datalist', { attrs: { id: 'exam-name-suggestions' } });
  const nameInput = el('input', {
    attrs: {
      id: 'exam-name',
      type: 'text',
      maxlength: '120',
      required: '',
      list: 'exam-name-suggestions',
      autocomplete: 'off',
    },
  });
  const dateLabel = el('label', { attrs: { for: 'exam-date' } });
  const dateInput = el('input', { attrs: { id: 'exam-date', type: 'date', required: '' } });
  const topicsLabel = el('label', { attrs: { for: 'exam-topics' } });
  const topicsInput = el('textarea', { attrs: { id: 'exam-topics', rows: '3', maxlength: '500' } });
  const topicsHint = el('p', { className: 'form-hint' });
  const errorText = el('p', { className: 'form-error', attrs: { role: 'alert' } });
  errorText.hidden = true;
  const submit = el('button', { className: 'button button--primary', attrs: { type: 'submit' } });
  const cancel = el('button', {
    className: 'button button--secondary',
    attrs: { type: 'button' },
    on: { click: () => dialog.close() },
  });
  const form = el('form', { className: 'modal__panel', attrs: { novalidate: '' } }, [
    el('div', { className: 'generate-dialog__heading' }, [title]),
    subjectField,
    el('div', { className: 'form-field' }, [nameLabel, nameInput, suggestions]),
    el('div', { className: 'form-field' }, [dateLabel, dateInput]),
    el('div', { className: 'form-field' }, [topicsLabel, topicsInput, topicsHint]),
    errorText,
    el('div', { className: 'form-actions' }, [submit, cancel]),
  ]);
  const dialog = el(
    'dialog',
    { className: 'modal generate-dialog', attrs: { 'aria-labelledby': 'exam-dialog-title' } },
    [form],
  );
  document.body.append(dialog);
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });

  const fail = (message) => {
    errorText.textContent = message;
    errorText.hidden = !message;
  };

  function translate() {
    title.textContent = t(editing ? 'exams.editTitle' : 'exams.addTitle');
    subjectLabel.textContent = t('exams.subject');
    nameLabel.textContent = t('exams.name');
    dateLabel.textContent = t('exams.date');
    topicsLabel.textContent = t('exams.topics');
    topicsHint.textContent = t('exams.topicsHint');
    submit.textContent = t(editing ? 'exams.save' : 'exams.add');
    cancel.textContent = t('common.cancel');
    suggestions.replaceChildren(
      ...SUGGESTION_KEYS.map((key) =>
        el('option', { attrs: { value: t(`exams.suggest.${key}`) } }),
      ),
    );
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const name = nameInput.value.trim();
    if (!editing && !subjectSelect.value) return fail(t('exams.needSubject'));
    if (!name) return fail(t('exams.needName'));
    if (!dateInput.value) return fail(t('exams.needDate'));
    fail('');
    busy = true;
    setBusy(submit, true);
    try {
      const body = { title: name, exam_date: dateInput.value, topics: topicsInput.value.trim() };
      if (editing) {
        await updateExam(editing.id, body);
        dialog.close();
        await openExam(editing.id);
      } else {
        const exam = await createExam({ ...body, subject_id: subjectSelect.value });
        dialog.close();
        await openExam(exam.id, { push: true });
      }
    } catch (error) {
      fail(errorMessage(error));
    } finally {
      busy = false;
      setBusy(submit, false);
    }
  });

  return {
    async open(exam = null) {
      editing = exam;
      fail('');
      translate();
      const now = new Date();
      const pad = (value) => String(value).padStart(2, '0');
      dateInput.min = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      nameInput.value = exam?.title ?? '';
      dateInput.value = exam?.exam_date ?? '';
      topicsInput.value = exam?.topics ?? '';
      subjectField.hidden = Boolean(exam);
      if (!exam) {
        try {
          const data = await listSubjects();
          const items = data.items ?? data;
          subjectSelect.replaceChildren(
            ...items.map((subject) =>
              el('option', { attrs: { value: subject.id }, text: subject.name }),
            ),
          );
          if (!items.length) fail(t('exams.noSubjects'));
        } catch (error) {
          fail(errorMessage(error));
        }
      }
      dialog.showModal();
      nameInput.focus();
    },
  };
}

const examDialog = createExamDialog();

async function routeFromUrl() {
  const id = new URLSearchParams(window.location.search).get('id');
  if (id) {
    await openExam(id);
  } else if (openExamId) {
    closeExam();
  }
}

addButton.addEventListener('click', () => void examDialog.open());
window.addEventListener('popstate', () => {
  void routeFromUrl().catch((error) => showError(errorMessage(error)));
});
document.addEventListener('app:languagechange', () => {
  const reload = openExamId ? openExam(openExamId) : loadList();
  void reload.catch((error) => showError(errorMessage(error)));
});

const user = await requireAuth();
mountAppShell({ activeNav: 'exams', titleKey: 'exams.documentTitle', user });
mountNationalExams(nationalEl);
try {
  await loadList();
  await routeFromUrl();
} catch (error) {
  showError(errorMessage(error));
}
