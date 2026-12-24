// Choosing a national exam test, in two steps: pick a subject, then press Start. Start gives a
// practice test the AI writes; other years and the official tests (they open from naec.ge beside
// GiLu's answer sheet) are under "Choose another test". The open subject is in the address
// (/exams.html?subject=math), so the browser's back button works.

import { listNationalAttempts, listPastExams, startNationalExam } from '../api/national-exams.js';
import { t } from '../i18n/index.js';
import { el, icon, setBusy } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';
import { attemptHref, attemptTitle, subjectName, variantLabel } from './national-labels.js';

// The subjects GiLu puts first; the others stay one tap away.
export const MAIN_SUBJECTS = ['georgian', 'math', 'english'];

const RECENT_SHOWN = 3;
// Tests for schools that teach in another language are offered in the list, never picked by Start.
const TRANSLATED = ['az', 'hy'];

const subjectFromUrl = () => new URLSearchParams(window.location.search).get('subject');
const subjectHref = (key) => `/exams.html?subject=${encodeURIComponent(key)}`;

/**
 * Draw the section into ``container`` and keep it translated.
 * @param {HTMLElement} container
 */
export function mountNationalExams(container) {
  let catalog = null;
  let attempts = [];
  let subject = subjectFromUrl();
  let starting = false;
  const status = el('p', { className: 'text-muted', attrs: { role: 'status' } });
  const startError = el('p', { className: 'form-error', attrs: { role: 'alert' } });
  startError.hidden = true;

  const start = async (button, exam, kind) => {
    if (starting) return;
    starting = true;
    startError.hidden = true;
    const before = button.textContent;
    setBusy(button, true);
    button.textContent = t(kind === 'official' ? 'national.preparing' : 'national.writing');
    try {
      const attempt = await startNationalExam(exam.id, kind);
      window.location.href = attemptHref(attempt);
    } catch (error) {
      startError.textContent = errorMessage(error);
      startError.hidden = false;
      button.textContent = before;
      setBusy(button, false);
      starting = false;
    }
  };

  const startButton = (key, className, exam, kind, extra = {}) => {
    const button = el('button', {
      className: `button ${className}`,
      attrs: { type: 'button', ...extra },
      text: t(key),
    });
    button.addEventListener('click', () => void start(button, exam, kind));
    return button;
  };

  const openSubject = (key) => {
    subject = key;
    startError.hidden = true;
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
    container.querySelector('h1')?.focus({ preventScroll: true });
  };

  /** A link that works like one (new tab, copy) but changes step without reloading. */
  const stepLink = (key, className, children) =>
    el(
      'a',
      {
        className,
        attrs: { href: key ? subjectHref(key) : '/exams.html' },
        on: {
          click: (event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey) return;
            event.preventDefault();
            window.history.pushState(null, '', event.currentTarget.href);
            openSubject(key);
          },
        },
      },
      children,
    );

  const heading = (title, text) =>
    el('div', { className: 'page-header' }, [
      el('h1', { text: title, attrs: { id: 'national-title', tabindex: '-1' } }),
      el('p', { className: 'text-muted', text }),
    ]);

  const more = (title, children) =>
    el('details', { className: 'more' }, [
      el('summary', {}, [el('span', { text: title }), icon('expand_more')]),
      el('div', { className: 'more__body' }, children),
    ]);

  const yourTests = (list) => {
    if (!list.length) return null;
    return el('section', { className: 'line-section' }, [
      el('h2', { text: t('national.yourTests') }),
      el(
        'ul',
        { className: 'line-list' },
        list.map((attempt) =>
          el('li', {}, [
            el('a', { className: 'line-row', attrs: { href: attemptHref(attempt) } }, [
              el('span', { className: 'line-row__main' }, [
                el('span', { className: 'line-row__title', text: attemptTitle(attempt) }),
                el('span', {
                  className: 'line-row__detail',
                  text: t(
                    attempt.kind === 'official' ? 'national.kindReal' : 'national.kindSimilar',
                  ),
                }),
              ]),
              el('span', {
                className: 'line-row__value',
                text: attempt.status === 'graded' ? `${attempt.percent}%` : t('national.continue'),
              }),
            ]),
          ]),
        ),
      ),
    ]);
  };

  // ---- Step 1: a subject -----------------------------------------------------------------------

  const subjectStep = () => {
    const available = catalog.subjects.filter((key) =>
      catalog.items.some((item) => item.subject === key),
    );
    const others = available.filter((key) => !MAIN_SUBJECTS.includes(key));
    const mainLink = (key) => {
      const last = attempts.find((item) => item.subject === key && item.status === 'graded');
      return el('li', {}, [
        stepLink(key, 'national-subject', [
          el('span', { className: 'national-subject__name', text: subjectName(key) }),
          el('span', {
            className: 'national-subject__detail',
            text: last ? t('national.lastResult', { percent: last.percent }) : t('home.notTaken'),
          }),
        ]),
      ]);
    };
    return [
      heading(t('national.title'), t('national.subtitle')),
      el(
        'ul',
        { className: 'national__main' },
        MAIN_SUBJECTS.filter((key) => available.includes(key)).map(mainLink),
      ),
      others.length
        ? more(t('national.otherSubjects'), [
            el(
              'ul',
              { className: 'national__chips' },
              others.map((key) =>
                el('li', {}, [stepLink(key, 'national-chip', [subjectName(key)])]),
              ),
            ),
          ])
        : null,
      yourTests(attempts.slice(0, RECENT_SHOWN)),
    ];
  };

  // ---- Step 2: start ---------------------------------------------------------------------------

  /** The newest test this student has not taken yet, or simply the newest. */
  const suggested = (exams) => {
    const usual = exams.filter((exam) => !TRANSLATED.includes(exam.variant));
    const pool = usual.length ? usual : exams;
    return pool.find((exam) => !attempts.some((item) => item.exam_id === exam.id)) ?? pool[0];
  };

  const otherTests = (exams) =>
    more(t('national.otherTests'), [
      el('p', { className: 'text-muted', text: t('national.otherTestsHint') }),
      el(
        'ul',
        { className: 'line-list' },
        exams.map((exam) => {
          const name = `${exam.year} · ${variantLabel(exam.variant)}`;
          const action = (key, kind) =>
            startButton(key, 'button--secondary', exam, kind, {
              'aria-label': `${name}, ${t(key)}`,
            });
          return el('li', { className: 'line-row line-row--actions' }, [
            el('span', { className: 'line-row__main' }, [
              el('span', { className: 'line-row__title', text: name }),
              exam.has_audio
                ? el('span', { className: 'line-row__detail', text: t('national.audio') })
                : null,
            ]),
            el('span', { className: 'line-row__buttons' }, [
              action('national.practiceShort', 'generated'),
              action('national.officialShort', 'official'),
            ]),
          ]);
        }),
      ),
    ]);

  const startStep = () => {
    const exams = catalog.items
      .filter((item) => item.subject === subject)
      .sort((a, b) => b.year - a.year);
    const exam = suggested(exams);
    const mine = attempts.filter((item) => item.subject === subject);
    const open = mine.find((item) => item.status !== 'graded');
    return [
      stepLink(null, 'national__back', [
        icon('arrow_back', 'icon--sm'),
        el('span', { text: t('national.allSubjects') }),
      ]),
      heading(subjectName(subject), t('national.aboutTest', { year: exam.year })),
      el('div', { className: 'national__start' }, [
        open
          ? el('a', {
              className: 'button button--primary',
              attrs: { href: attemptHref(open) },
              text: t('national.continueTest'),
            })
          : null,
        startButton(
          open ? 'national.startNew' : 'national.makeSimilar',
          open ? 'button--secondary' : 'button--primary',
          exam,
          'generated',
        ),
        el('p', { className: 'text-muted', text: t('national.startHint') }),
      ]),
      startError,
      otherTests(exams),
      yourTests(mine.slice(0, RECENT_SHOWN)),
    ];
  };

  const render = () => {
    if (!catalog) {
      container.replaceChildren(status);
      return;
    }
    const known = catalog.items.some((item) => item.subject === subject);
    // The student's own exam dates are only shown beside the subject list (paper.css).
    container.dataset.step = known ? 'start' : 'subject';
    container.replaceChildren(
      ...[
        ...(known ? startStep() : subjectStep()),
        el('p', { className: 'national__note' }, [
          el('span', { text: t('national.note') }),
          ' ',
          el('a', {
            text: t('national.sourceLink'),
            attrs: { href: 'https://naec.ge', target: '_blank', rel: 'noopener noreferrer' },
          }),
        ]),
      ].filter(Boolean),
    );
  };

  status.textContent = t('common.loading');
  render();
  Promise.all([listPastExams(), listNationalAttempts(20).catch(() => ({ items: [] }))])
    .then(([data, mine]) => {
      catalog = data;
      attempts = mine.items;
      render();
    })
    .catch((error) => {
      status.textContent = errorMessage(error);
    });
  window.addEventListener('popstate', () => {
    subject = subjectFromUrl();
    render();
  });
  document.addEventListener('app:languagechange', render);
}
