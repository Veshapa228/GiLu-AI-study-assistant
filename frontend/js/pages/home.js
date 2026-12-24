// Today: one mistake to fix, one button and the main subjects. Everything else is under "See all".

import { requireAuth } from '../api/auth.js';
import { getNationalAttempt, getNationalProgress } from '../api/national-exams.js';
import { getProgressSummary } from '../api/progress.js';
import { mountAppShell } from '../components/app-shell.js';
import { MAIN_SUBJECTS } from '../components/national-exams.js';
import { attemptHref, attemptTitle, subjectName } from '../components/national-labels.js';
import { birdScene } from '../components/bird.js';
import { answerPaper, lostPoints, points, samplePaper, verdict } from '../components/paper.js';
import { openPhotoStudy } from '../components/photo-study.js';
import { mountReminderPrompt } from '../components/study-reminders.js';
import { weakTopicList } from '../components/weak-topics.js';
import { t } from '../i18n/index.js';
import { el, icon } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';

const LOST_TASKS_SHOWN = 5;
const TOPICS_SHOWN = 3;

const titleEl = document.getElementById('page-title');
const subtitleEl = document.getElementById('page-subtitle');
const focusEl = document.getElementById('today-focus');
const topicsEl = document.getElementById('today-topics');
const subjectsEl = document.getElementById('today-subjects');
const moreEl = document.getElementById('today-more');
const lostEl = document.getElementById('today-lost');
const continueEl = document.getElementById('today-continue');
const errorEl = document.getElementById('today-error');

let national = null;
let lastAttempt = null;
let continueStudying = null;

const taskHref = (number) => `${attemptHref(lastAttempt)}#task-${encodeURIComponent(number)}`;
const subjectHref = (key) => `/exams.html?subject=${encodeURIComponent(key)}`;

/** Tasks of the last test that lost points, the most expensive first. */
function lostTasks() {
  return (lastAttempt?.results ?? [])
    .filter((result) => lostPoints(result) > 0)
    .sort((a, b) => lostPoints(b) - lostPoints(a));
}

function setHeading(title, subtitle) {
  titleEl.textContent = title;
  subtitleEl.textContent = subtitle;
}

function primaryLink(href, text) {
  return el('a', { className: 'button button--primary', attrs: { href }, text });
}

/** Before the first test: an example of the grading and one way to start. */
function renderFirstTest() {
  setHeading(t('home.firstTitle'), t('home.firstSubtitle'));
  focusEl.replaceChildren(
    samplePaper(),
    el('div', { className: 'marked__side' }, [
      el('p', { text: t('home.firstText') }),
      primaryLink('/exams.html', t('home.chooseTest')),
    ]),
  );
}

function renderLastTest(tasks) {
  const title = attemptTitle(lastAttempt);
  if (!tasks.length) {
    setHeading(t('home.fullTitle'), t('home.fullSubtitle', { test: title }));
    focusEl.replaceChildren(
      el('div', { className: 'marked__bird' }, [birdScene('full')]),
      el('div', { className: 'marked__side' }, [primaryLink('/exams.html', t('home.chooseTest'))]),
    );
    return;
  }
  const total = tasks.reduce((sum, result) => sum + lostPoints(result), 0);
  setHeading(
    t('home.recoverTitle', { count: points(total) }),
    t('home.recoverSubtitle', { test: title }),
  );
  const [worst] = tasks;
  const question = lastAttempt.questions.find((item) => item.number === worst.number) ?? {
    number: worst.number,
  };
  focusEl.replaceChildren(
    answerPaper({
      question,
      result: worst,
      answer: lastAttempt.answers?.[worst.number] ?? '',
      photos: lastAttempt.photos.filter((photo) => photo.number === worst.number),
    }),
    el('div', { className: 'marked__side' }, [
      el('p', { text: t('national.taskLabel', { number: worst.number }) }),
      el('p', { className: 'marked__score' }, [
        el('strong', { text: points(worst.earned) }),
        ' ',
        el('span', { text: t('home.outOf', { points: points(worst.points) }) }),
      ]),
      verdict(worst),
      primaryLink(
        subjectHref(lastAttempt.subject),
        t('home.practiseSubject', { subject: subjectName(lastAttempt.subject) }),
      ),
      el('a', {
        className: 'marked__more',
        attrs: { href: attemptHref(lastAttempt) },
        text: t('home.seeAllMarks'),
      }),
    ]),
  );
}

function row({ href, onClick, title, detail, end }) {
  const children = [
    el('span', { className: 'line-row__main' }, [
      el('span', { className: 'line-row__title', text: title }),
      detail ? el('span', { className: 'line-row__detail', text: detail }) : null,
    ]),
    end ?? icon('chevron_right'),
  ];
  return el('li', {}, [
    href
      ? el('a', { className: 'line-row', attrs: { href } }, children)
      : el(
          'button',
          { className: 'line-row', attrs: { type: 'button' }, on: { click: onClick } },
          children,
        ),
  ]);
}

function section(container, title, rows) {
  container.hidden = !rows.length;
  container.replaceChildren(el('h2', { text: title }), el('ul', { className: 'line-list' }, rows));
}

function renderLostList(tasks) {
  const rows = tasks.slice(1, LOST_TASKS_SHOWN + 1).map((result) =>
    row({
      href: taskHref(result.number),
      title: t('national.taskLabel', { number: result.number }),
      detail: result.feedback,
      end: el('span', {
        className: 'line-row__lost',
        text: t('home.lostShort', { count: points(lostPoints(result)) }),
      }),
    }),
  );
  section(lostEl, t('home.lostTitle'), rows);
}

/** The topics that cost the most points over the latest tests of every subject. */
function renderTopics() {
  const items = national.weak_topics.slice(0, TOPICS_SHOWN);
  topicsEl.hidden = !items.length;
  if (topicsEl.hidden) return;
  const exams = new Map(national.subjects.map((item) => [item.subject, item.last_exam_id]));
  topicsEl.replaceChildren(
    el('h2', { text: t('topics.title') }),
    ...weakTopicList(items, { examFor: (subject) => exams.get(subject), showSubject: true }),
  );
}

function renderSubjects() {
  const bySubject = new Map((national?.subjects ?? []).map((item) => [item.subject, item]));
  const unfinished = new Map(
    (national?.in_progress ?? []).map((attempt) => [attempt.subject, attempt]),
  );
  section(
    subjectsEl,
    t('home.subjectsTitle'),
    MAIN_SUBJECTS.map((key) => {
      const item = bySubject.get(key);
      const open = unfinished.get(key);
      if (open) {
        return row({
          href: attemptHref(open),
          title: subjectName(key),
          detail: t('national.dashUnfinished'),
          end: el('span', { className: 'line-row__value', text: t('national.continue') }),
        });
      }
      return row({
        href: subjectHref(key),
        title: subjectName(key),
        detail: item ? t('home.testsTaken', { count: item.attempts }) : t('home.notTaken'),
        end: el('span', {
          className: 'line-row__value',
          text: item ? `${item.last_percent}%` : t('national.dashStart'),
        }),
      });
    }),
  );
}

function renderContinue() {
  // Unfinished tests in the main subjects are already in the list above.
  const others = (national?.in_progress ?? []).filter(
    (attempt) => !MAIN_SUBJECTS.includes(attempt.subject),
  );
  const rows = others.map((attempt) =>
    row({
      href: attemptHref(attempt),
      title: attemptTitle(attempt),
      detail: t('national.dashUnfinished'),
    }),
  );
  if (continueStudying) {
    rows.push(
      row({
        href: continueStudying.href,
        title: continueStudying.title,
        detail: t(continueStudying.suggested_action),
      }),
    );
  }
  rows.push(
    row({
      onClick: () => void openPhotoStudy(),
      title: t('photoStudy.title'),
      detail: t('home.photoHint'),
    }),
  );
  section(continueEl, t('home.continueTitle'), rows);
}

function render() {
  if (!national) return;
  const tasks = lostTasks();
  focusEl.hidden = false;
  if (lastAttempt) renderLastTest(tasks);
  else renderFirstTest();
  renderLostList(tasks);
  renderTopics();
  renderSubjects();
  renderContinue();
  moreEl.hidden = false;
}

const user = await requireAuth();
mountAppShell({ activeNav: 'dashboard', titleKey: 'home.documentTitle', user });
document.addEventListener('app:languagechange', render);
try {
  // The study summary is an extra: without it the page still shows the exams.
  const [progress, summary] = await Promise.all([
    getNationalProgress(),
    getProgressSummary().catch(() => null),
  ]);
  if (progress.recent.length) lastAttempt = await getNationalAttempt(progress.recent[0].id);
  continueStudying = summary?.continue_studying ?? null;
  national = progress;
  render();
  // Asked once, and only after the first test: before that there is nothing to remind about.
  if (progress.graded) mountReminderPrompt(document.getElementById('today-reminders'));
} catch (error) {
  focusEl.hidden = true;
  errorEl.textContent = errorMessage(error);
  errorEl.hidden = false;
}
document.getElementById('main').setAttribute('aria-busy', 'false');
