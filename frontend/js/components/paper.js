// The exam paper: a student's answer on squared notebook paper with the teacher's red pen beside
// it. Red is used only for lost points, so it always means the same thing.

import { t } from '../i18n/index.js';
import { el, icon } from '../utils/dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Points as text; marking schemes can give halves. */
export function points(value) {
  return String(Math.round(value * 10) / 10);
}

/** How many points a graded task lost (never negative). */
export function lostPoints(result) {
  return Math.max(0, result.points - result.earned);
}

/** Right, partly right or wrong as a sign and a word, so it never depends on colour alone. */
export function verdict(result) {
  const lost = lostPoints(result);
  const kind = !lost ? 'right' : result.earned > 0 ? 'partly' : 'wrong';
  return el('span', { className: `verdict verdict--${kind}` }, [
    kind === 'partly'
      ? el('span', { className: 'verdict__half', attrs: { 'aria-hidden': 'true' } })
      : icon(kind === 'right' ? 'check' : 'close', 'icon--sm'),
    el('span', { text: t(`mark.${kind}`) }),
  ]);
}

/** The red "−2" in the margin, read out as "2 points lost". */
function marginMark(lost) {
  return el('p', { className: 'paper__mark' }, [
    el('span', { attrs: { 'aria-hidden': 'true' }, text: `−${points(lost)}` }),
    el('span', {
      className: 'visually-hidden',
      text: t('paper.lost', { count: points(lost) }),
    }),
  ]);
}

/**
 * One graded task: the printed question, then the student's answer on squared paper.
 * @param {object} options
 * @param {object} options.question - The task: number, kind and, for practice tests, its text.
 * @param {object} options.result - earned, points, feedback and correct_answer.
 * @param {string} options.answer - What the student typed or chose.
 * @param {Array<{url: string}>} [options.photos] - Photos of handwritten work.
 */
export function answerPaper({ question, result, answer, photos = [] }) {
  const lost = lostPoints(result);
  // "ბ) 10": the letter alone means little once the options are gone.
  const withText = (letter) => {
    const text = question.choices?.[question.options?.indexOf(letter)];
    return text ? `${letter}) ${text}` : letter;
  };
  const paper = el('div', { className: 'paper' }, [
    lost ? marginMark(lost) : null,
    el('div', { className: 'paper__body' }, [
      answer || !photos.length
        ? el('p', {
            className: `paper__answer${answer ? '' : ' is-empty'}`,
            text: !answer
              ? t('national.noAnswer')
              : question.kind === 'choice'
                ? t('national.yourAnswer', { answer: withText(answer) })
                : answer,
          })
        : null,
      ...photos.map((photo, index) =>
        el(
          'a',
          {
            className: 'paper__photo',
            attrs: { href: photo.url, target: '_blank', rel: 'noopener' },
          },
          [
            el('img', {
              attrs: {
                src: photo.url,
                alt: t('national.photoAlt', { number: question.number, index: index + 1 }),
                loading: 'lazy',
              },
            }),
          ],
        ),
      ),
      lost && result.correct_answer
        ? el('p', {
            className: 'paper__note',
            text: t('national.correctAnswer', { answer: withText(result.correct_answer) }),
          })
        : null,
      result.feedback
        ? el('p', { className: `paper__note${lost ? '' : ' is-plain'}`, text: result.feedback })
        : null,
    ]),
  ]);
  return el('div', { className: 'answer' }, [
    question.text ? el('p', { className: 'answer__question', text: question.text }) : null,
    paper,
  ]);
}

/** A hand-drawn circle around a mistake. */
function circled(text) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 100 42');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M4 23C5 5 38 3 62 4s37 8 35 19-28 16-52 15S1 33 5 18');
  svg.append(path);
  return el('span', { className: 'paper__circled' }, [text, svg]);
}

/** A made-up example, labelled as one: shows what grading looks like before the first test. */
export function samplePaper() {
  const note = (key) => el('p', { className: 'paper__note', attrs: { 'data-i18n': key } });
  const line = (children) => el('p', { className: 'paper__hand' }, children);
  const paper = el('figure', { className: 'paper paper--sample' }, [
    el('p', { className: 'paper__mark', text: '−2', attrs: { 'aria-hidden': 'true' } }),
    el('div', { className: 'paper__body' }, [
      line(['2(x − 3) = x + 4']),
      line([circled('2x − 3 = x + 4')]),
      note('paper.sampleNote'),
      line(['x = 7']),
      note('paper.sampleAnswer'),
      el('figcaption', { className: 'paper__caption', attrs: { 'data-i18n': 'paper.sample' } }),
    ]),
  ]);
  for (const node of paper.querySelectorAll('[data-i18n]')) {
    node.textContent = t(node.dataset.i18n);
  }
  return paper;
}

/**
 * The signed-out pages' picture: a marked exam sheet lying on a desk, with the hummingbird on its
 * corner. A made-up example, labelled as one, and hidden from screen readers.
 */
export function deskPaper() {
  const hand = (children) => el('p', { className: 'paper__hand' }, children);
  const note = (key) => el('p', { className: 'desk__note', text: t(key) });
  const task = (number, printed, score, lost, work) =>
    el('div', { className: 'desk__task' }, [
      lost ? el('p', { className: 'desk__margin', text: lost }) : null,
      el('p', { className: 'desk__printed' }, [
        el('strong', { text: t('national.taskLabel', { number }) }),
        el('span', { text: printed }),
      ]),
      el('p', { className: `desk__score${lost ? ' is-lost' : ''}`, text: score }),
      ...work,
    ]);
  return el('div', { className: 'desk', attrs: { 'aria-hidden': 'true' } }, [
    el('div', { className: 'desk__under' }),
    el('div', { className: 'desk__sheet' }, [
      el('p', { className: 'desk__head' }, [
        el('span', { text: t('national.subject.math') }),
        el('span', { text: t('paper.sample') }),
      ]),
      task('3', '2(x − 3) = x + 4', '1/3', '−2', [
        hand([circled('2x − 3 = x + 4')]),
        note('paper.sampleNote'),
        hand(['x = 7']),
        note('paper.sampleAnswer'),
      ]),
      task('4', 'x² − 5x + 6 = 0', '3/3', null, [
        hand(['(x − 2)(x − 3) = 0']),
        hand(['x = 2,  x = 3']),
      ]),
    ]),
    el('img', { className: 'desk__bird', attrs: { src: '/assets/logo-mark.png', alt: '' } }),
  ]);
}
