import { requireAuth } from '../api/auth.js';
import {
  createQuiz,
  deleteQuiz,
  getQuiz,
  listQuizzes,
  startAttempt,
  submitAttempt,
} from '../api/study.js';
import { mountAppShell } from '../components/app-shell.js';
import { shareButton } from '../components/share-dialog.js';
import { createGenerateDialog, openFromLink } from '../components/generate-dialog.js';
import { t } from '../i18n/index.js';
import { renderMathText } from '../utils/math.js';
import { el, emptyState, icon } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';
import { confirmAction } from '../components/confirm-dialog.js';

const listEl = document.getElementById('quizzes-list');
const panelEl = document.getElementById('quiz-panel');
const errorEl = document.getElementById('quizzes-error');
const generateButton = document.getElementById('generate-quiz');

const generator = createGenerateDialog({
  kind: 'quiz',
  onGenerate: async ({ subjectId, documentId, count, language }) => {
    await createQuiz(subjectId, documentId, count, language);
    await load();
  },
});

function showError(message) {
  errorEl.textContent = message;
  errorEl.hidden = !message;
}

async function load() {
  const data = await listQuizzes();
  if (!data.items.length) {
    listEl.replaceChildren(
      emptyState({
        title: t('quizzes.emptyTitle'),
        text: t('quizzes.empty'),
        action: el(
          'button',
          {
            className: 'button button--primary',
            attrs: { type: 'button' },
            on: { click: () => void generator.open() },
          },
          [t('quizzes.generate')],
        ),
      }),
    );
    return;
  }
  listEl.replaceChildren(
    ...data.items.map((quiz) =>
      el('article', { className: 'study-card' }, [
        el('h2', { className: 'study-card__title', text: quiz.title }),
        el('p', {
          className: 'text-body-sm text-muted',
          text: t('quizzes.questionCount', { count: quiz.question_count }),
        }),
        el('div', { className: 'study-card__actions' }, [
          el(
            'button',
            {
              className: 'button button--primary button--sm',
              attrs: { type: 'button' },
              on: { click: () => void takeQuiz(quiz.id) },
            },
            [t('quizzes.take')],
          ),
          shareButton({ itemType: 'quiz', itemId: quiz.id, title: quiz.title }),
          el(
            'button',
            {
              className: 'button button--secondary button--sm',
              attrs: { type: 'button' },
              on: {
                click: async () => {
                  if (
                    !(await confirmAction(t('quizzes.deleteConfirm'), {
                      confirmLabel: t('common.delete'),
                    }))
                  )
                    return;
                  try {
                    await deleteQuiz(quiz.id);
                    await load();
                  } catch (error) {
                    showError(errorMessage(error));
                  }
                },
              },
            },
            [t('quizzes.delete')],
          ),
        ]),
      ]),
    ),
  );
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

// Redraws the open quiz or its results in the new language (set while one is shown).
let rerenderPanel = null;

// Stops the countdown of a timed mock exam (exam prep); a no-op for ordinary quizzes.
let stopTimer = () => {};

function closeQuiz() {
  stopTimer();
  rerenderPanel = null;
  panelEl.hidden = true;
  panelEl.replaceChildren();
}

function progressBar(done, total) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  return el(
    'div',
    {
      className: 'study-progress',
      attrs: {
        role: 'progressbar',
        'aria-valuemin': '0',
        'aria-valuemax': String(total),
        'aria-valuenow': String(done),
      },
    },
    [el('span', { className: 'study-progress__bar', style: { width: `${percent}%` } })],
  );
}

function runnerHeader(title, subtitle) {
  return el('div', { className: 'quiz-runner__top' }, [
    el('div', { className: 'quiz-runner__titles' }, [
      el('h2', { className: 'quiz-runner__title', text: title }),
      subtitle ? el('span', { className: 'quiz-runner__count', text: subtitle }) : null,
    ]),
    el(
      'button',
      {
        className: 'icon-button',
        attrs: { type: 'button', 'aria-label': t('quizzes.close') },
        on: { click: closeQuiz },
      },
      [icon('close')],
    ),
  ]);
}

async function takeQuiz(quizId) {
  showError('');
  const quiz = await getQuiz(quizId);
  const attempt = await startAttempt(quizId);
  const questions = quiz.questions;
  const answers = new Map();
  let index = 0;
  let submitting = false;
  panelEl.hidden = false;

  // Timed mock exams: a countdown that hands in the answers when it reaches zero. Questions
  // may be skipped; left open, they count as wrong.
  const timed = Boolean(quiz.time_limit_minutes);
  const timerEl = el('div', { className: 'quiz-timer', attrs: { role: 'timer' } });
  stopTimer();
  if (timed) {
    const deadline = Date.now() + quiz.time_limit_minutes * 60_000;
    const tick = () => {
      const left = Math.max(0, Math.round((deadline - Date.now()) / 1000));
      const minutes = Math.floor(left / 60);
      const seconds = String(left % 60).padStart(2, '0');
      timerEl.replaceChildren(
        icon('timer', 'icon--sm'),
        el('span', { className: 'visually-hidden', text: t('quizzes.timeLeft') }),
        el('span', { text: `${minutes}:${seconds}` }),
      );
      timerEl.classList.toggle('is-low', left <= 60);
      if (left === 0) {
        stopTimer();
        void submit({ timeUp: true });
      }
    };
    const handle = window.setInterval(tick, 1000);
    stopTimer = () => {
      window.clearInterval(handle);
      stopTimer = () => {};
    };
    tick();
  }

  const render = () => {
    const question = questions[index];
    const total = questions.length;
    const last = index === total - 1;
    const chosen = answers.get(question.id);
    const options = question.options || [];

    const next = el(
      'button',
      {
        className: 'button button--primary',
        attrs: { type: 'button', ...(chosen || timed ? {} : { disabled: '' }) },
        on: { click: () => (last ? void submit() : go(index + 1)) },
      },
      last
        ? [el('span', { text: t('quizzes.submit') }), icon('check', 'icon--sm')]
        : [el('span', { text: t('quizzes.next') }), icon('arrow_forward', 'icon--sm')],
    );

    const optionList = el(
      'div',
      {
        className: 'quiz-options',
        attrs: { role: 'radiogroup', 'aria-labelledby': 'quiz-question' },
      },
      options.map((option, optionIndex) =>
        el('label', { className: `quiz-option${chosen === option ? ' is-selected' : ''}` }, [
          el('input', {
            attrs: {
              type: 'radio',
              name: `q-${question.id}`,
              value: option,
              ...(chosen === option ? { checked: '' } : {}),
            },
            on: {
              change: () => {
                answers.set(question.id, option);
                for (const tile of optionList.querySelectorAll('.quiz-option')) {
                  tile.classList.toggle('is-selected', tile.querySelector('input').checked);
                }
                next.disabled = false;
                const bar = panelEl.querySelector('.study-progress__bar');
                if (bar) bar.style.width = `${Math.round((answers.size / total) * 100)}%`;
                panelEl.querySelectorAll('.quiz-dot')[index]?.classList.add('is-answered');
              },
            },
          }),
          el('span', { className: 'quiz-option__letter', text: LETTERS[optionIndex] || '•' }),
          el('span', { className: 'quiz-option__text' }, [renderMathText(String(option))]),
          el('span', { className: 'quiz-option__check' }, [icon('check_circle', 'icon--sm')]),
        ]),
      ),
    );

    panelEl.replaceChildren(
      el('section', { className: 'quiz-runner' }, [
        runnerHeader(quiz.title, t('quizzes.questionOf', { current: index + 1, total })),
        timed
          ? el('div', { className: 'quiz-timed' }, [
              timerEl,
              el('span', {
                className: 'quiz-timed__hint',
                text: t('quizzes.timedHint', { minutes: quiz.time_limit_minutes }),
              }),
            ])
          : null,
        progressBar(answers.size, total),
        el('div', { className: 'quiz-question' }, [
          question.topic
            ? el('span', { className: 'quiz-question__topic', text: question.topic })
            : null,
          el(
            'h3',
            {
              className: 'quiz-question__text',
              attrs: { id: 'quiz-question' },
            },
            [renderMathText(question.question_text)],
          ),
          optionList,
        ]),
        el('div', { className: 'quiz-nav' }, [
          el(
            'button',
            {
              className: 'button button--secondary',
              attrs: { type: 'button', ...(index === 0 ? { disabled: '' } : {}) },
              on: { click: () => go(index - 1) },
            },
            [icon('arrow_back', 'icon--sm'), el('span', { text: t('quizzes.previous') })],
          ),
          el(
            'div',
            { className: 'quiz-dots', attrs: { 'aria-hidden': 'true' } },
            questions.map((q, i) =>
              el('span', {
                className: `quiz-dot${i === index ? ' is-current' : ''}${answers.has(q.id) ? ' is-answered' : ''}`,
              }),
            ),
          ),
          next,
        ]),
      ]),
    );
  };

  const go = (target) => {
    index = Math.max(0, Math.min(questions.length - 1, target));
    render();
    panelEl.querySelector('.quiz-option input')?.focus({ preventScroll: true });
  };

  const submit = async ({ timeUp = false } = {}) => {
    if (submitting) return;
    const payload = questions.map((question) => ({
      question_id: question.id,
      given_answer: answers.get(question.id) || '',
    }));
    const firstMissing = payload.findIndex((item) => !item.given_answer);
    if (firstMissing !== -1 && !timeUp) {
      if (!timed) {
        showError(t('quizzes.answerAll'));
        go(firstMissing);
        return;
      }
      const sure = await confirmAction(t('quizzes.submitEarly'), {
        confirmLabel: t('quizzes.submit'),
        danger: false,
      });
      if (!sure) {
        go(firstMissing);
        return;
      }
    }
    submitting = true;
    try {
      const result = await submitAttempt(quizId, attempt.id, payload);
      stopTimer();
      showError(timeUp ? t('quizzes.timeUp') : '');
      renderResults(quiz, result);
    } catch (error) {
      showError(errorMessage(error));
    } finally {
      submitting = false;
    }
  };

  rerenderPanel = render;
  render();
  panelEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderResults(quiz, result) {
  rerenderPanel = () => renderResults(quiz, result);
  const { score, max_score: max } = result.attempt;
  const percent = max ? Math.round((score / max) * 100) : 0;
  const tone = percent >= 80 ? 'great' : percent >= 50 ? 'good' : 'low';
  const byId = new Map(quiz.questions.map((q) => [q.id, q]));

  panelEl.replaceChildren(
    el('section', { className: 'quiz-runner' }, [
      runnerHeader(quiz.title, t('quizzes.resultTitle')),
      el('div', { className: `quiz-score quiz-score--${tone}` }, [
        el(
          'div',
          {
            className: 'quiz-score__ring',
            style: { '--score': String(percent) },
          },
          [el('span', { className: 'quiz-score__percent', text: `${percent}%` })],
        ),
        el('div', { className: 'quiz-score__text' }, [
          el('strong', { text: t(`quizzes.verdict.${tone}`) }),
          el('span', { className: 'text-muted', text: t('quizzes.score', { score, max }) }),
        ]),
      ]),
      el(
        'ol',
        { className: 'quiz-review' },
        result.answers.map((answer) => {
          const question = byId.get(answer.question_id);
          return el(
            'li',
            { className: `quiz-review__item ${answer.is_correct ? 'is-correct' : 'is-wrong'}` },
            [
              el('span', { className: 'quiz-review__icon' }, [
                icon(answer.is_correct ? 'check_circle' : 'error', 'icon--sm'),
              ]),
              el('div', { className: 'quiz-review__body' }, [
                el(
                  'p',
                  {
                    className: 'quiz-review__question',
                  },
                  [renderMathText(question?.question_text || '')],
                ),
                el('p', { className: 'quiz-review__line' }, [
                  el('span', { className: 'text-muted', text: `${t('quizzes.yourAnswer')} ` }),
                  el('span', { className: 'quiz-review__given' }, [
                    renderMathText(answer.given_answer),
                  ]),
                ]),
                answer.is_correct
                  ? null
                  : el('p', { className: 'quiz-review__line' }, [
                      el('span', {
                        className: 'text-muted',
                        text: `${t('quizzes.correctAnswer')} `,
                      }),
                      el(
                        'span',
                        {
                          className: 'quiz-review__correct',
                        },
                        [renderMathText(answer.correct_answer)],
                      ),
                    ]),
                answer.explanation
                  ? el('p', { className: 'quiz-review__explanation' }, [
                      renderMathText(answer.explanation),
                    ])
                  : null,
              ]),
            ],
          );
        }),
      ),
      el('div', { className: 'quiz-nav quiz-nav--end' }, [
        el(
          'button',
          {
            className: 'button button--secondary',
            attrs: { type: 'button' },
            on: { click: closeQuiz },
          },
          [t('quizzes.backToList')],
        ),
        el(
          'button',
          {
            className: 'button button--primary',
            attrs: { type: 'button' },
            on: { click: () => void takeQuiz(quiz.id).catch((e) => showError(errorMessage(e))) },
          },
          [icon('refresh', 'icon--sm'), el('span', { text: t('quizzes.tryAgain') })],
        ),
      ]),
    ]),
  );
}

generateButton.addEventListener('click', () => void generator.open());

// Lists and the open quiz are drawn from code, so they are redrawn in the new language.
document.addEventListener('app:languagechange', () => {
  void load().catch((error) => showError(errorMessage(error)));
  rerenderPanel?.();
});

const user = await requireAuth();
mountAppShell({ activeNav: 'quizzes', titleKey: 'quizzes.documentTitle', user });
try {
  await load();
  const deepLinkId = new URLSearchParams(window.location.search).get('id');
  if (deepLinkId) {
    await takeQuiz(deepLinkId);
  }
  openFromLink(generator);
} catch (error) {
  showError(errorMessage(error));
}
