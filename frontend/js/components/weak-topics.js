// The topics that lose the most points in national exam tests. Each row starts a practice test on
// that topic alone.

import { startNationalExam } from '../api/national-exams.js';
import { t } from '../i18n/index.js';
import { el, icon, setBusy } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';
import { attemptHref, subjectName, topicName } from './national-labels.js';
import { points } from './paper.js';

/** Points lost by topic in one graded test, in the shape of the progress endpoint's list. */
export function attemptTopics(attempt) {
  const byTopic = new Map();
  for (const result of attempt.results ?? []) {
    if (!result.topic) continue;
    const entry = byTopic.get(result.topic) ?? {
      subject: attempt.subject,
      topic: result.topic,
      lost: 0,
      points: 0,
    };
    entry.lost += Math.max(0, result.points - result.earned);
    entry.points += result.points;
    byTopic.set(result.topic, entry);
  }
  return [...byTopic.values()].filter((item) => item.lost > 0).sort((a, b) => b.lost - a.lost);
}

function topicRow(item, { examId, showSubject, onError }) {
  const lost = t('topics.lost', { lost: points(item.lost), points: points(item.points) });
  const main = el('span', { className: 'line-row__main' }, [
    el('span', { className: 'line-row__title', text: topicName(item.subject, item.topic) }),
    el('span', {
      className: 'line-row__detail',
      text: showSubject ? `${subjectName(item.subject)} · ${lost}` : lost,
    }),
  ]);
  // A written practice test cannot test listening.
  if (item.topic === 'listening' || !examId) return el('div', { className: 'line-row' }, [main]);
  const label = el('span', {
    className: 'line-row__value line-row__action',
    text: t('national.practiceShort'),
  });
  const button = el('button', { className: 'line-row', attrs: { type: 'button' } }, [
    main,
    label,
    icon('chevron_right'),
  ]);
  button.addEventListener('click', async () => {
    setBusy(button, true);
    label.textContent = t('national.writing');
    onError('');
    try {
      window.location.href = attemptHref(
        await startNationalExam(examId, 'generated', { topic: item.topic }),
      );
    } catch (error) {
      onError(errorMessage(error));
      label.textContent = t('national.practiceShort');
      setBusy(button, false);
    }
  });
  return button;
}

/**
 * @param {Array<{subject: string, topic: string, lost: number, points: number}>} items
 * @param {object} options
 * @param {(subject: string) => string|undefined} options.examFor - The test whose style to follow.
 * @param {boolean} [options.showSubject] - Name the subject in each row.
 */
export function weakTopicList(items, { examFor, showSubject = false }) {
  const errorEl = el('p', { className: 'form-error', attrs: { role: 'alert', hidden: '' } });
  const onError = (message) => {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  };
  return [
    el(
      'ul',
      { className: 'line-list' },
      items.map((item) =>
        el('li', {}, [topicRow(item, { examId: examFor(item.subject), showSubject, onError })]),
      ),
    ),
    errorEl,
  ];
}
