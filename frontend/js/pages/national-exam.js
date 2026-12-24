// Taking a Georgian national exam test: the real test opens from naec.ge beside GiLu's answer
// sheet (or, for a similar test, the AI's tasks are shown here). Answers are kept in the browser
// until they are handed in; then the choices are checked against the official key and the AI
// grades the written answers.

import { requireAuth } from '../api/auth.js';
import {
  addNationalPhoto,
  deleteNationalPhoto,
  getNationalAttempt,
  startNationalExam,
  submitNationalAttempt,
} from '../api/national-exams.js';
import { mountAppShell } from '../components/app-shell.js';
import { birdScene } from '../components/bird.js';
import { confirmAction } from '../components/confirm-dialog.js';
import { attemptHref, attemptTitle } from '../components/national-labels.js';
import { attemptTopics, weakTopicList } from '../components/weak-topics.js';
import { answerPaper, lostPoints, points, verdict } from '../components/paper.js';
import { getLanguage, t } from '../i18n/index.js';
import { el, emptyState, icon, setBusy } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';

const root = document.getElementById('national-exam');
const BACK_HREF = '/exams.html#national-exams';
const WARN_SECONDS = 5 * 60;

let attempt = null;
let answers = {};
let timerId = null;
let submitting = false;
let mistakesOnly = false;

const storageKey = () => `gilu.national.${attempt.id}`;
const placeKey = () => `${storageKey()}.place`;

function loadAnswers() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey()) ?? '{}');
    return saved && typeof saved === 'object' ? saved : {};
  } catch {
    return {};
  }
}

function saveAnswers() {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(answers));
  } catch {
    // Storage full or blocked: the answers stay on the page.
  }
}

function forgetAnswers() {
  try {
    localStorage.removeItem(storageKey());
    localStorage.removeItem(placeKey());
  } catch {
    // Storage blocked: nothing was saved.
  }
}

function deadline() {
  if (!attempt.time_limit_minutes) return null;
  return new Date(attempt.created_at).getTime() + attempt.time_limit_minutes * 60_000;
}

function formatClock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

function photosOf(number) {
  return (attempt.photos ?? []).filter((photo) => photo.number === number);
}

function isAnswered(question) {
  return Boolean((answers[question.number] ?? '').trim() || photosOf(question.number).length);
}

function answeredCount() {
  return attempt.questions.filter(isAnswered).length;
}

function kindTag() {
  return el('span', {
    className: 'ne-tag',
    text: t(attempt.kind === 'official' ? 'national.kindReal' : 'national.kindSimilar'),
  });
}

// ---- Taking the test --------------------------------------------------------------------------

function choiceButtons(question, { withText = false } = {}) {
  const group = el('div', {
    className: `ne-choices${withText ? ' ne-choices--text' : ''}`,
    attrs: {
      role: 'radiogroup',
      'aria-label': t('national.taskLabel', { number: question.number }),
    },
  });
  // Like any radio group: one stop for Tab, arrow keys move and choose.
  const draw = () => {
    const chosen = question.options.indexOf(answers[question.number]);
    buttons.forEach((button, index) => {
      button.classList.toggle('is-selected', index === chosen);
      button.setAttribute('aria-checked', String(index === chosen));
      button.tabIndex = index === Math.max(0, chosen) ? 0 : -1;
    });
  };
  const choose = (letter) => {
    answers[question.number] = letter;
    saveAnswers();
    draw();
    updateProgress();
  };
  const buttons = question.options.map((letter, index) =>
    el(
      'button',
      {
        className: 'ne-choice',
        attrs: { type: 'button', role: 'radio' },
        on: {
          // A second press takes the answer back.
          click: () => choose(answers[question.number] === letter ? '' : letter),
          keydown: (event) => {
            const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
            if (!step) return;
            event.preventDefault();
            const next = (index + step + buttons.length) % buttons.length;
            choose(question.options[next]);
            buttons[next].focus();
          },
        },
      },
      [
        el('span', { className: 'ne-choice__letter', text: letter }),
        withText && question.choices
          ? el('span', { className: 'ne-choice__text', text: question.choices[index] })
          : null,
      ],
    ),
  );
  group.append(...buttons);
  draw();
  return group;
}

// ---- Photos of handwritten work ---------------------------------------------------------------

const PHOTOS_PER_TASK = 3;
const PHOTO_MAX_SIDE = 2000;

/** Phone photos are large: send a JPEG at most 2000px on its longest side. */
async function shrinkPhoto(file) {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type) && file.type !== '') return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return blob ? new File([blob], 'answer.jpg', { type: 'image/jpeg' }) : file;
  } catch {
    return file; // the server checks the type and size
  }
}

function photoBox(question) {
  const list = el('ul', { className: 'ne-photos__list' });
  const error = el('p', { className: 'form-error ne-photos__error', attrs: { role: 'alert' } });
  error.hidden = true;
  const input = el('input', {
    className: 'visually-hidden',
    attrs: { type: 'file', accept: 'image/*', tabindex: '-1', 'aria-hidden': 'true' },
  });
  const add = el(
    'button',
    { className: 'button button--secondary button--sm', attrs: { type: 'button' } },
    [icon('photo_camera', 'icon--sm'), el('span', { text: t('national.addPhoto') })],
  );
  add.addEventListener('click', () => input.click());

  const draw = () => {
    const photos = photosOf(question.number);
    list.replaceChildren(
      ...photos.map((photo, index) => {
        const remove = el(
          'button',
          {
            className: 'ne-photo__remove',
            attrs: { type: 'button', 'aria-label': t('national.removePhoto') },
          },
          [icon('close', 'icon--sm')],
        );
        remove.addEventListener('click', async () => {
          remove.disabled = true;
          try {
            await deleteNationalPhoto(attempt.id, photo.id);
            attempt.photos = attempt.photos.filter((p) => p.id !== photo.id);
            draw();
            updateProgress();
          } catch (err) {
            remove.disabled = false;
            error.textContent = errorMessage(err);
            error.hidden = false;
          }
        });
        return el('li', { className: 'ne-photo' }, [
          el('a', { attrs: { href: photo.url, target: '_blank', rel: 'noopener' } }, [
            el('img', {
              attrs: {
                src: photo.url,
                alt: t('national.photoAlt', { number: question.number, index: index + 1 }),
                loading: 'lazy',
              },
            }),
          ]),
          remove,
        ]);
      }),
    );
    add.hidden = photos.length >= PHOTOS_PER_TASK;
  };

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    error.hidden = true;
    setBusy(add, true);
    try {
      const photo = await addNationalPhoto(attempt.id, question.number, await shrinkPhoto(file));
      attempt.photos = [...(attempt.photos ?? []), photo];
      draw();
      updateProgress();
    } catch (err) {
      error.textContent = errorMessage(err);
      error.hidden = false;
    } finally {
      setBusy(add, false);
    }
  });
  draw();
  return el('div', { className: 'ne-photos' }, [
    list,
    el('div', { className: 'ne-photos__actions' }, [
      add,
      el('span', { className: 'ne-photos__hint', text: t('national.photoHint') }),
    ]),
    input,
    error,
  ]);
}

function openAnswer(question) {
  const id = `ne-answer-${question.number}`;
  const field = el('textarea', {
    className: 'ne-open__input',
    attrs: {
      id,
      rows: '4',
      maxlength: '6000',
      placeholder: t('national.writePlaceholder'),
    },
    on: {
      input: (event) => {
        answers[question.number] = event.target.value;
        saveAnswers();
        updateProgress();
      },
    },
  });
  field.value = answers[question.number] ?? '';
  return { id, field, photos: photoBox(question) };
}

function pointsLabel(points) {
  return t('national.points', { count: points });
}

function officialSheet() {
  const choices = attempt.questions.filter((q) => q.kind === 'choice');
  const written = attempt.questions.filter((q) => q.kind !== 'choice');
  return el('section', { className: 'ne-sheet', attrs: { 'aria-label': t('national.sheet') } }, [
    choices.length
      ? el('div', { className: 'ne-sheet__group' }, [
          el('h2', { className: 'ne-sheet__title', text: t('national.choiceTasks') }),
          el(
            'ol',
            { className: 'ne-rows' },
            choices.map((q) =>
              el('li', { className: 'ne-row' }, [
                el('span', { className: 'ne-row__number', text: q.number }),
                choiceButtons(q),
              ]),
            ),
          ),
        ])
      : null,
    written.length
      ? el('div', { className: 'ne-sheet__group' }, [
          el('h2', { className: 'ne-sheet__title', text: t('national.writtenTasks') }),
          el('p', { className: 'ne-sheet__hint', text: t('national.writtenHint') }),
          ...written.map((q) => {
            const { id, field, photos } = openAnswer(q);
            return el('div', { className: 'ne-open' }, [
              el('label', { className: 'ne-open__label', attrs: { for: id } }, [
                el('strong', { text: t('national.taskLabel', { number: q.number }) }),
                el('span', { text: pointsLabel(q.points) }),
              ]),
              field,
              photos,
            ]);
          }),
        ])
      : null,
  ]);
}

// ---- Practice tests: one task at a time -------------------------------------------------------

// Where the student is: the task shown (the number after the last one is the final check), the
// tasks marked "come back to this" and the ones already opened.
let place = { current: 0, flags: [], seen: [] };
let mapEl = null;
let stepEl = null;

function loadPlace() {
  const empty = { current: 0, flags: [], seen: [] };
  try {
    const saved = JSON.parse(localStorage.getItem(placeKey()) ?? 'null');
    if (!saved || !Array.isArray(saved.flags) || !Array.isArray(saved.seen)) return empty;
    const current = Math.min(Math.max(0, Number(saved.current) || 0), attempt.questions.length);
    return { current, flags: saved.flags, seen: saved.seen };
  } catch {
    return empty;
  }
}

function savePlace() {
  try {
    localStorage.setItem(placeKey(), JSON.stringify(place));
  } catch {
    // Storage full or blocked: the place is kept until the page closes.
  }
}

function goTo(index) {
  place.current = index;
  savePlace();
  drawStep();
  window.scrollTo({ top: 0, behavior: 'instant' });
  // Screen readers continue from the new task.
  stepEl.querySelector('h2').focus({ preventScroll: true });
}

function taskState(question, index) {
  if (place.flags.includes(question.number)) return 'flagged';
  if (isAnswered(question)) return 'answered';
  return place.seen.includes(question.number) && index !== place.current ? 'skipped' : 'new';
}

const STATE_ICONS = { answered: 'check', flagged: 'flag', skipped: 'remove' };

function drawMap() {
  if (!mapEl) return;
  const states = attempt.questions.map(taskState);
  const cells = attempt.questions.map((question, index) => {
    const state = states[index];
    const label = `${t('national.taskLabel', { number: question.number })}. ${t(`national.state.${state}`)}`;
    return el('li', {}, [
      el(
        'button',
        {
          className: `ne-map__cell is-${state}`,
          attrs: {
            type: 'button',
            'aria-label': label,
            ...(index === place.current ? { 'aria-current': 'step' } : {}),
          },
          on: { click: () => goTo(index) },
        },
        [
          el('span', { text: question.number }),
          STATE_ICONS[state] ? icon(STATE_ICONS[state], 'icon--sm') : null,
        ],
      ),
    ]);
  });
  const legend = ['answered', 'skipped', 'flagged'].filter((state) => states.includes(state));
  mapEl.replaceChildren(
    el('h2', { className: 'ne-map__title', text: t('national.allTasks') }),
    el('p', {
      className: 'ne-map__count',
      text: t('national.answered', { done: answeredCount(), total: attempt.questions.length }),
    }),
    el('ol', { className: 'ne-map__grid' }, cells),
    el(
      'ul',
      { className: 'ne-map__legend', attrs: { 'aria-hidden': 'true' } },
      legend.map((state) =>
        el('li', {}, [
          icon(STATE_ICONS[state], 'icon--sm'),
          el('span', { text: t(`national.state.${state}`) }),
        ]),
      ),
    ),
  );
}

function flagButton(question) {
  const button = el('button', { className: 'ne-flag', attrs: { type: 'button' } }, [
    icon('flag', 'icon--sm'),
    el('span', { text: t('national.flag') }),
  ]);
  const draw = () =>
    button.setAttribute('aria-pressed', String(place.flags.includes(question.number)));
  button.addEventListener('click', () => {
    place.flags = place.flags.includes(question.number)
      ? place.flags.filter((number) => number !== question.number)
      : [...place.flags, question.number];
    savePlace();
    draw();
    drawMap();
  });
  draw();
  return button;
}

function stepButton(key, className, onClick) {
  return el('button', {
    className: `button ${className}`,
    attrs: { type: 'button' },
    text: t(key),
    on: { click: onClick },
  });
}

function taskStep(question, index) {
  const total = attempt.questions.length;
  const parts = [];
  if (question.kind === 'choice') {
    parts.push(
      el('p', { className: 'ne-step__text', text: question.text }),
      choiceButtons(question, { withText: true }),
    );
  } else {
    const { id, field, photos } = openAnswer(question);
    parts.push(
      el('label', { className: 'ne-step__text', attrs: { for: id }, text: question.text }),
      field,
      photos,
    );
  }
  return [
    el('div', { className: 'ne-step__head' }, [
      el('h2', {
        attrs: { tabindex: '-1' },
        text: t('national.stepOf', { number: question.number, total }),
      }),
      el('span', { className: 'ne-step__points', text: pointsLabel(question.points) }),
    ]),
    ...parts,
    flagButton(question),
    el('div', { className: 'ne-step__nav' }, [
      index
        ? stepButton('national.stepBack', 'button--secondary', () => goTo(index - 1))
        : el('span'),
      stepButton(
        index === total - 1 ? 'national.stepReview' : 'national.stepNext',
        'button--primary',
        () => goTo(index + 1),
      ),
    ]),
  ];
}

/** The last step: what is still open, then one button to hand the test in. */
function reviewStep() {
  const indexed = attempt.questions.map((question, index) => ({ question, index }));
  const missing = indexed.filter(({ question }) => !isAnswered(question));
  const flagged = indexed.filter(({ question }) => place.flags.includes(question.number));
  const jump = (list) =>
    el(
      'ul',
      { className: 'ne-jump' },
      list.map(({ question, index }) =>
        el('li', {}, [
          el('button', {
            attrs: {
              type: 'button',
              'aria-label': t('national.reviewOpen', { number: question.number }),
            },
            text: question.number,
            on: { click: () => goTo(index) },
          }),
        ]),
      ),
    );
  const handIn = stepButton('national.submit', 'button--primary', () =>
    submit({ button: handIn, confirmed: true }),
  );
  return [
    el('div', { className: 'ne-step__head' }, [
      el('h2', { attrs: { tabindex: '-1' }, text: t('national.reviewTitle') }),
    ]),
    el('p', {
      text: missing.length
        ? t('national.reviewMissing', { count: missing.length })
        : t('national.reviewAll'),
    }),
    missing.length ? jump(missing) : null,
    flagged.length
      ? el('p', { text: t('national.reviewFlagged', { count: flagged.length }) })
      : null,
    flagged.length ? jump(flagged) : null,
    el('p', { className: 'text-muted', text: t('national.submitConfirm') }),
    el('div', { className: 'ne-step__nav' }, [
      stepButton('national.stepBack', 'button--secondary', () =>
        goTo(missing[0]?.index ?? attempt.questions.length - 1),
      ),
      handIn,
    ]),
  ];
}

function drawStep() {
  const question = attempt.questions[place.current];
  if (question && !place.seen.includes(question.number)) {
    place.seen = [...place.seen, question.number];
    savePlace();
  }
  const parts = question ? taskStep(question, place.current) : reviewStep();
  stepEl.replaceChildren(...parts.filter(Boolean));
  drawMap();
}

function generatedSheet() {
  place = loadPlace();
  stepEl = el('section', { className: 'ne-step' });
  mapEl = el('nav', { className: 'ne-map', attrs: { 'aria-label': t('national.allTasks') } });
  drawStep();
  return el('div', { className: 'ne-steps' }, [stepEl, mapEl]);
}

// Computers show naec.ge's own PDF inside the page. Phone browsers cannot, so there the test
// opens on naec.ge in a new tab and the student comes back to write the answers.
function paperPanel() {
  const native =
    navigator.pdfViewerEnabled !== false && window.matchMedia('(min-width: 900px)').matches;
  const openLink = el(
    'a',
    {
      className: `button ${native ? 'button--secondary button--sm' : 'button--primary'}`,
      attrs: { href: attempt.test_url, target: '_blank', rel: 'noopener noreferrer' },
    },
    [
      icon('open_in_new', 'icon--sm'),
      el('span', { text: t(native ? 'national.openTest' : 'national.openOnNaec') }),
    ],
  );
  const audio = attempt.audio_url
    ? el('div', { className: 'ne-audio' }, [
        el('span', { className: 'ne-audio__label' }, [
          icon('headphones', 'icon--sm'),
          el('span', { text: t('national.audio') }),
        ]),
        el('audio', {
          attrs: { controls: '', preload: 'none', src: attempt.audio_url },
        }),
      ])
    : null;
  return el(
    'section',
    { className: 'ne-paper', attrs: { 'aria-label': t('national.test') } },
    [
      el('div', { className: 'ne-paper__bar' }, [
        el('span', { className: 'ne-paper__source' }, [
          icon('description', 'icon--sm'),
          el('span', { text: t('national.fromNaec') }),
        ]),
        native ? openLink : null,
      ]),
      audio,
      native
        ? el('iframe', {
            className: 'ne-paper__frame',
            attrs: {
              src: `${attempt.test_url}#view=FitH`,
              title: t('national.test'),
              referrerpolicy: 'no-referrer',
            },
          })
        : el('div', { className: 'ne-paper__open' }, [
            el('p', { text: t('national.openOnNaecText') }),
            openLink,
          ]),
    ].filter(Boolean),
  );
}

// Phones: a dock at the bottom switches between the test and the answer sheet.
let dockEl = null;
let answersCountEls = [];
let selectTab = null;

function phoneDock(layout) {
  const make = (tab, iconName, label, extra = null) => {
    const button = el(
      'button',
      {
        className: 'ne-tabs__tab',
        attrs: { type: 'button', role: 'tab', 'data-tab': tab },
      },
      [
        icon(iconName, 'icon--sm'),
        el('span', { className: 'ne-tabs__label', text: label }),
        extra,
      ].filter(Boolean),
    );
    button.addEventListener('click', () => selectTab(tab));
    return button;
  };
  answersCountEls = [el('span', { className: 'ne-tabs__count' })];
  const tabs = [
    make('test', 'description', t('national.tabTest')),
    make('answers', 'edit', t('national.tabAnswers'), answersCountEls[0]),
  ];
  const tablist = el(
    'div',
    { className: 'ne-tabs', attrs: { role: 'tablist', 'aria-label': t('national.test') } },
    tabs,
  );
  selectTab = (tab) => {
    if (layout.dataset.tab === tab) return;
    layout.dataset.tab = tab;
    tablist.dataset.active = tab;
    for (const button of tabs) {
      const on = button.dataset.tab === tab;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-selected', String(on));
    }
    window.scrollTo({ top: 0 });
    layout.querySelector('.ne-sheet')?.scrollTo({ top: 0 });
  };
  selectTab('test');
  return el('div', { className: 'ne-dock' }, [tablist]);
}

let progressEl = null;
let clockEl = null;

function updateProgress() {
  drawMap();
  if (!progressEl) return;
  const total = attempt.questions.length;
  const done = answeredCount();
  progressEl.textContent = t('national.answered', { done, total });
  for (const count of answersCountEls) count.textContent = `${done}/${total}`;
  progressEl.style.setProperty('--progress', `${Math.round((100 * done) / total)}%`);
}

function tick() {
  const end = deadline();
  if (!end || !clockEl) return;
  const left = (end - Date.now()) / 1000;
  clockEl.querySelector('span').textContent = formatClock(left);
  clockEl.classList.toggle('is-warning', left <= WARN_SECONDS && left > 0);
  clockEl.classList.toggle('is-over', left <= 0);
  if (left <= 0) {
    clearInterval(timerId);
    timerId = null;
    void submit({ timeUp: true });
  }
}

function renderTaking() {
  answers = loadAnswers();
  // While a test is taken the app's top bar is hidden; the back arrow leaves the test.
  document.body.classList.add('ne-focus');
  const submitButton = el(
    'button',
    { className: 'button button--primary', attrs: { type: 'button' } },
    [icon('check', 'icon--sm'), el('span', { text: t('national.submit') })],
  );
  submitButton.addEventListener('click', () => void submit({ button: submitButton }));
  const official = attempt.kind === 'official';
  mapEl = null;
  progressEl = official ? el('span', { className: 'ne-bar__progress' }) : null;
  clockEl = deadline()
    ? el('span', { className: 'ne-bar__clock', attrs: { role: 'timer' } }, [
        icon('timer', 'icon--sm'),
        el('span', { text: '' }),
      ])
    : null;
  const bar = el('div', { className: 'ne-bar' }, [
    el(
      'a',
      {
        className: 'icon-button ne-bar__back',
        attrs: { href: BACK_HREF, 'aria-label': t('national.back') },
      },
      [icon('arrow_back')],
    ),
    el('div', { className: 'ne-bar__title' }, [
      el('h1', { text: attemptTitle(attempt) }),
      el('div', { className: 'ne-bar__meta' }, [kindTag(), progressEl]),
    ]),
    clockEl,
    // Practice tests are handed in from their last step.
    official ? submitButton : null,
  ]);
  const layout = el('div', { className: `ne-layout${official ? ' ne-layout--split' : ''}` }, [
    ...[official ? paperPanel() : null, official ? officialSheet() : generatedSheet()].filter(
      Boolean,
    ),
  ]);
  root.replaceChildren(
    bar,
    el('p', { className: 'form-error ne-error', attrs: { role: 'alert' } }),
    layout,
  );
  // On the body: the page's fade-in transform would otherwise stop it staying in place.
  dockEl?.remove();
  answersCountEls = [];
  dockEl = official ? phoneDock(layout) : null;
  if (dockEl) document.body.append(dockEl);
  root.querySelector('.ne-error').hidden = true;
  updateProgress();
  if (clockEl) {
    const end = deadline();
    if (end - Date.now() > 0) {
      tick();
      timerId = setInterval(tick, 1000);
    } else {
      clockEl.querySelector('span').textContent = t('national.timeUp');
      clockEl.classList.add('is-over');
    }
  }
}

async function submit({ button = null, timeUp = false, confirmed = false } = {}) {
  if (submitting) return;
  const missing = attempt.questions.length - answeredCount();
  if (!timeUp && !confirmed) {
    const message = missing
      ? t('national.submitMissing', { count: missing })
      : t('national.submitConfirm');
    const ok = await confirmAction(message, {
      confirmLabel: t('national.submit'),
      danger: false,
      title: t('national.submitTitle'),
    });
    if (!ok) return;
  }
  submitting = true;
  if (button) setBusy(button, true);
  if (timerId) clearInterval(timerId);
  timerId = null;
  const grading = el('div', { className: 'ne-grading', attrs: { role: 'status' } }, [
    birdScene('marking'),
    el('strong', { text: t(timeUp ? 'national.timeUpGrading' : 'national.grading') }),
    el('span', { className: 'text-muted', text: t('national.gradingHint') }),
  ]);
  root.append(grading);
  try {
    const clean = Object.fromEntries(
      Object.entries(answers).filter(([, value]) => String(value).trim()),
    );
    attempt = await submitNationalAttempt(attempt.id, clean, getLanguage());
    forgetAnswers();
    renderResults();
    window.scrollTo({ top: 0 });
  } catch (error) {
    grading.remove();
    const errorEl = root.querySelector('.ne-error');
    errorEl.textContent = errorMessage(error);
    errorEl.hidden = false;
    if (button) setBusy(button, false);
  } finally {
    submitting = false;
  }
}

// ---- Results ----------------------------------------------------------------------------------

function resultMessage(value) {
  if (value >= 85) return t('national.resultGreat');
  if (value >= 60) return t('national.resultGood');
  if (value >= 35) return t('national.resultOk');
  return t('national.resultLow');
}

async function startAgain(button, kind) {
  setBusy(button, true);
  try {
    const next = await startNationalExam(attempt.exam_id, kind);
    window.location.href = attemptHref(next);
  } catch (error) {
    setBusy(button, false);
    const errorEl = root.querySelector('.ne-error');
    errorEl.textContent = errorMessage(error);
    errorEl.hidden = false;
  }
}

function resultRow(question, result) {
  const id = `task-${question.number}`;
  const head = [
    el('h3', { text: t('national.taskLabel', { number: question.number }) }),
    verdict(result),
    el('span', {
      className: 'ne-result__points',
      text: t('national.earned', { earned: points(result.earned), points: points(result.points) }),
    }),
  ];
  const paper = answerPaper({
    question,
    result,
    answer: attempt.answers?.[question.number] ?? '',
    photos: photosOf(question.number),
  });
  // Nothing to fix in a right answer: it stays one line until it is opened.
  if (!lostPoints(result)) {
    return el('li', { className: 'ne-result', attrs: { id, tabindex: '-1' } }, [
      el('details', {}, [
        el('summary', { className: 'ne-result__head' }, [...head, icon('expand_more')]),
        paper,
      ]),
    ]);
  }
  return el('li', { className: 'ne-result', attrs: { id, tabindex: '-1' } }, [
    el('div', { className: 'ne-result__head' }, head),
    paper,
  ]);
}

function renderResults() {
  document.body.classList.remove('ne-focus');
  dockEl?.remove();
  dockEl = null;
  const value = attempt.percent ?? 0;
  const results = attempt.results ?? [];
  const byNumber = new Map(attempt.questions.map((q) => [q.number, q]));
  const choiceResults = results.filter((r) => byNumber.get(r.number)?.kind === 'choice');
  const writtenResults = results.filter((r) => byNumber.get(r.number)?.kind !== 'choice');
  const sum = (list, key) => list.reduce((total, r) => total + r[key], 0);

  const topics = attemptTopics(attempt);
  const lostTotal = results.reduce((total, r) => total + lostPoints(r), 0);

  const similar = el('button', { className: 'button button--primary', attrs: { type: 'button' } }, [
    el('span', { text: t('national.trySimilar') }),
  ]);
  similar.addEventListener('click', () => void startAgain(similar, 'generated'));
  const retake = el(
    'button',
    { className: 'button button--secondary', attrs: { type: 'button' } },
    [icon('refresh', 'icon--sm'), el('span', { text: t('national.retakeReal') })],
  );
  retake.addEventListener('click', () => void startAgain(retake, 'official'));

  const list = el('ol', { className: 'ne-results' });
  const drawList = () => {
    list.replaceChildren(
      ...results
        .filter((r) => !mistakesOnly || r.earned < r.points)
        .map((r) => resultRow(byNumber.get(r.number) ?? { number: r.number, kind: 'open' }, r)),
    );
  };
  drawList();
  const filter = el('label', { className: 'ne-filter' }, [
    el('input', {
      attrs: { type: 'checkbox' },
      on: {
        change: (event) => {
          mistakesOnly = event.target.checked;
          drawList();
        },
      },
    }),
    el('span', { text: t('national.mistakesOnly') }),
  ]);

  root.replaceChildren(
    el('div', { className: 'ne-bar ne-bar--results' }, [
      el(
        'a',
        {
          className: 'icon-button ne-bar__back',
          attrs: { href: BACK_HREF, 'aria-label': t('national.back') },
        },
        [icon('arrow_back')],
      ),
      el('div', { className: 'ne-bar__title' }, [
        el('h1', { text: attemptTitle(attempt) }),
        el('div', { className: 'ne-bar__meta' }, [kindTag()]),
      ]),
    ]),
    el('p', { className: 'form-error ne-error', attrs: { role: 'alert', hidden: '' } }),
    el('section', { className: 'ne-score' }, [
      el('div', { className: 'ne-score__body' }, [
        el('p', { className: 'ne-score__points' }, [
          el('strong', { text: points(sum(results, 'earned')) }),
          el('span', { text: ` / ${attempt.max_score} ${t('national.pointsShort')}` }),
        ]),
        lostTotal
          ? el('p', {
              className: 'ne-score__lost',
              text: t('national.lostTotal', { count: points(lostTotal) }),
            })
          : null,
        el('p', { className: 'ne-score__message', text: resultMessage(value) }),
        el('div', { className: 'ne-score__parts' }, [
          choiceResults.length
            ? el('span', {
                text: t('national.choiceScore', {
                  right: choiceResults.filter((r) => r.earned >= r.points).length,
                  total: choiceResults.length,
                }),
              })
            : null,
          writtenResults.length
            ? el('span', {
                text: t('national.writtenScore', {
                  earned: sum(writtenResults, 'earned'),
                  points: sum(writtenResults, 'points'),
                }),
              })
            : null,
        ]),
        el('div', { className: 'ne-score__actions' }, [
          similar,
          attempt.kind === 'official' ? retake : null,
          attempt.key_url
            ? el(
                'a',
                {
                  className: 'button button--secondary',
                  attrs: { href: attempt.key_url, target: '_blank', rel: 'noopener noreferrer' },
                },
                [icon('fact_check', 'icon--sm'), el('span', { text: t('national.officialKey') })],
              )
            : null,
        ]),
      ]),
      results.length && !lostTotal ? birdScene('full') : null,
    ]),
    topics.length
      ? el('section', { className: 'line-section ne-topics' }, [
          el('h2', { text: t('topics.testTitle') }),
          ...weakTopicList(topics, { examFor: () => attempt.exam_id }),
        ])
      : '',
    el('section', { className: 'ne-breakdown' }, [
      el('div', { className: 'ne-breakdown__head' }, [
        el('h2', { text: t('national.breakdown') }),
        filter,
      ]),
      list,
    ]),
  );
  // Today links straight to one task: /national-exam.html?attempt=…#task-12
  if (window.location.hash.startsWith('#task-')) {
    const task = document.getElementById(window.location.hash.slice(1));
    task?.scrollIntoView({ block: 'center' });
    task?.focus({ preventScroll: true });
  }
}

// ---- Start ------------------------------------------------------------------------------------

function render() {
  if (!attempt) return;
  if (attempt.status === 'graded') renderResults();
  else if (!submitting) {
    if (timerId) clearInterval(timerId);
    renderTaking();
  }
}

const user = await requireAuth();
mountAppShell({ activeNav: 'exams', titleKey: 'national.documentTitle', user });
document.addEventListener('app:languagechange', render);
const attemptId = new URLSearchParams(window.location.search).get('attempt');
try {
  if (!attemptId) throw new Error('missing');
  attempt = await getNationalAttempt(attemptId);
  render();
} catch (error) {
  root.replaceChildren(
    emptyState({
      title: t('national.notFound'),
      text: attemptId ? errorMessage(error) : '',
      action: el('a', { className: 'button button--primary', attrs: { href: BACK_HREF } }, [
        t('national.back'),
      ]),
    }),
  );
}
