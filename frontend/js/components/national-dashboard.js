// The dashboard's national exams card: the average score, tests graded, a bar per subject (last
// score, with a mark at the best) and unfinished tests to continue.

import { getNationalProgress } from '../api/national-exams.js';
import { t } from '../i18n/index.js';
import { el, icon } from '../utils/dom.js';
import { attemptHref, attemptTitle, subjectName } from './national-labels.js';
import { weakTopicList } from './weak-topics.js';

const TOPICS_SHOWN = 6;
const ALL_HREF = '/exams.html#national-exams';

/** @param {HTMLElement} container */
export function mountNationalProgress(container) {
  let data = null;

  const render = () => {
    if (!data) return;
    const head = el('div', { className: 'national-dash__head' }, [
      el('h2', { attrs: { id: 'national-dash-title' }, text: t('national.dashTitle') }),
      el('a', { className: 'button button--secondary button--sm', attrs: { href: ALL_HREF } }, [
        t(data.graded ? 'national.dashAll' : 'national.dashStart'),
      ]),
    ]);
    if (!data.graded && !data.in_progress.length) {
      container.replaceChildren(
        head,
        el('div', { className: 'national-dash__empty' }, [
          el('p', { text: t('national.dashEmpty') }),
          el('a', { className: 'button button--primary', attrs: { href: ALL_HREF } }, [
            icon('timer', 'icon--sm'),
            el('span', { text: t('national.dashStart') }),
          ]),
        ]),
      );
      return;
    }
    const subjects = [...data.subjects].sort((a, b) => b.attempts - a.attempts).slice(0, 6);
    container.replaceChildren(
      ...[
        head,
        data.graded
          ? el('div', { className: 'national-dash__stats' }, [
              el('div', { className: 'national-dash__stat' }, [
                el('strong', { text: `${data.average_percent}%` }),
                el('span', { text: t('national.dashAverage') }),
              ]),
              el('div', { className: 'national-dash__stat' }, [
                el('strong', { text: String(data.graded) }),
                el('span', { text: t('national.dashTests') }),
              ]),
            ])
          : null,
        subjects.length
          ? el(
              'ul',
              { className: 'national-dash__subjects' },
              subjects.map((item) =>
                el('li', { className: 'national-dash__subject' }, [
                  el('div', { className: 'national-dash__bar' }, [
                    el('span', {
                      className: 'national-dash__bar-name',
                      text: subjectName(item.subject),
                    }),
                    el(
                      'div',
                      {
                        className: 'national-dash__track',
                        attrs: {
                          role: 'img',
                          'aria-label': `${item.last_percent}%, ${t('national.dashBest', { value: item.best_percent })}`,
                        },
                      },
                      [
                        el('span', {
                          className: 'national-dash__fill',
                          style: { '--value': `${item.last_percent}%` },
                        }),
                        el('span', {
                          className: 'national-dash__best',
                          style: { '--value': `${item.best_percent}%` },
                        }),
                      ],
                    ),
                  ]),
                  el('span', { className: 'national-dash__value' }, [
                    `${item.last_percent}%`,
                    el('small', { text: t('national.dashBest', { value: item.best_percent }) }),
                  ]),
                ]),
              ),
            )
          : null,
        data.weak_topics.length
          ? el('div', { className: 'national-dash__topics' }, [
              el('h3', { text: t('topics.title') }),
              ...weakTopicList(data.weak_topics.slice(0, TOPICS_SHOWN), {
                examFor: (key) => data.subjects.find((item) => item.subject === key)?.last_exam_id,
                showSubject: true,
              }),
            ])
          : null,
        data.in_progress.length
          ? el('div', {}, [
              el('h3', { text: t('national.dashUnfinished') }),
              el(
                'ul',
                { className: 'line-list' },
                data.in_progress.map((attempt) =>
                  el('li', {}, [
                    el('a', { className: 'line-row', attrs: { href: attemptHref(attempt) } }, [
                      el('span', { className: 'line-row__main' }, [
                        el('span', {
                          className: 'line-row__title',
                          text: attemptTitle(attempt),
                        }),
                        el('span', {
                          className: 'line-row__detail',
                          text: t(
                            attempt.kind === 'official'
                              ? 'national.kindReal'
                              : 'national.kindSimilar',
                          ),
                        }),
                      ]),
                      el('span', {
                        className: 'line-row__value',
                        text: t('national.continue'),
                      }),
                    ]),
                  ]),
                ),
              ),
            ])
          : null,
      ].filter(Boolean),
    );
  };

  container.hidden = true;
  getNationalProgress()
    .then((result) => {
      data = result;
      container.hidden = false;
      render();
    })
    .catch(() => {
      container.hidden = true;
    });
  document.addEventListener('app:languagechange', render);
}
