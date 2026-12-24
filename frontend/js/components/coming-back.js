// "Coming back" on the admin page: who signed up, who used GiLu again and who is drifting away.

import { apiRequest } from '../api/client.js';
import { getLanguage, t } from '../i18n/index.js';
import { el, icon } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';
import { dateFormat } from '../utils/format.js';

const PAGE_SIZE = 20;
const PILL = { slipping: 'paused', away: 'user', active: 'active' };

/** "24 Dec 2026" from "2026-12-24", without shifting the day to this computer's time zone. */
function dayText(iso, options = { dateStyle: 'medium' }) {
  return dateFormat(getLanguage(), { ...options, timeZone: 'UTC' }).format(
    new Date(`${iso}T00:00:00Z`),
  );
}

function stat(labelKey, value, iconName, tone) {
  return el('div', { className: `admin-stat admin-stat--${tone}` }, [
    el('span', { className: 'admin-stat__icon', attrs: { 'aria-hidden': 'true' } }, [
      icon(iconName),
    ]),
    el('span', { className: 'admin-stat__body' }, [
      el('span', { className: 'admin-stat__value', text: String(value) }),
      el('span', { className: 'admin-stat__label', text: t(labelKey) }),
    ]),
  ]);
}

/** A table whose cells carry their column name, so phones can show each row as a small card. */
function table(captionKey, headings, rows) {
  return el('div', { className: 'admin-table-wrap' }, [
    el('table', { className: 'admin-table back-table' }, [
      el('caption', { className: 'visually-hidden', text: t(captionKey) }),
      el('thead', {}, [
        el(
          'tr',
          {},
          headings.map((key) => el('th', { attrs: { scope: 'col' }, text: t(key) })),
        ),
      ]),
      el(
        'tbody',
        {},
        rows.map((cells) =>
          el(
            'tr',
            {},
            cells.map((cell, index) =>
              el('td', { attrs: { 'data-label': t(headings[index]) } }, [
                el('span', { className: 'back-table__value' }, [cell]),
              ]),
            ),
          ),
        ),
      ),
    ]),
  ]);
}

function returnRow(item) {
  // "8 of 20": the share alone would hide how few students it is about.
  const share = item.eligible
    ? `${t('admin.back.ofTotal', { count: item.returned, total: item.eligible })} (${Math.round((100 * item.returned) / item.eligible)}%)`
    : t('admin.back.tooEarly');
  return [
    t('admin.back.dayN', { day: item.day }),
    item.first_day === item.last_day
      ? t('admin.back.dayExact', { day: item.first_day })
      : t('admin.back.dayRange', { first: item.first_day, last: item.last_day }),
    share,
  ];
}

function weekRow(week) {
  const short = { day: 'numeric', month: 'short' };
  return [
    `${dayText(week.start, short)} – ${dayText(week.end, short)}`,
    t('admin.back.ofTotal', { count: week.active, total: week.signed_up }),
  ];
}

function statusText(student) {
  if (!student.last_active) return t('admin.back.never');
  if (student.quiet_days === 0) return t('admin.back.today');
  if (student.quiet_days === 1) return t('admin.back.yesterday');
  return t('admin.back.daysAgo', { days: student.quiet_days });
}

function studentRow(student) {
  // Signed up in the last days and not seen yet: neither active nor drifting away.
  const isNew = !student.last_active && student.status === 'active';
  return [
    el('span', { className: 'admin-user__names' }, [
      el('span', { className: 'admin-user__name', text: student.display_name }),
      el('span', { className: 'admin-user__email', text: `@${student.username}` }),
    ]),
    el('span', { className: `admin-pill admin-pill--${isNew ? 'user' : PILL[student.status]}` }, [
      el('span', { text: t(`admin.back.status.${isNew ? 'new' : student.status}`) }),
    ]),
    student.last_active
      ? `${dayText(student.last_active)} (${statusText(student)})`
      : statusText(student),
    dayText(student.signed_up),
    String(student.active_days),
    String(student.tests_finished),
  ];
}

/** @param {HTMLElement} container - the empty section on the admin page. */
export async function mountComingBack(container) {
  let query = {}; // sign-up dates; the server chooses the period at first
  let offset = 0;
  let data = null;
  let request = 0;

  const from = el('input', { attrs: { type: 'date', id: 'back-from', required: '' } });
  const to = el('input', { attrs: { type: 'date', id: 'back-to', required: '' } });
  const field = (input, key) =>
    el('div', { className: 'form-field' }, [
      el('label', { text: t(key), attrs: { for: input.id, 'data-i18n': key } }),
      input,
    ]);
  const form = el('form', { className: 'back-period' }, [
    field(from, 'admin.back.from'),
    field(to, 'admin.back.to'),
    el('button', {
      className: 'button button--secondary',
      text: t('admin.back.show'),
      attrs: { type: 'submit', 'data-i18n': 'admin.back.show' },
    }),
  ]);
  const error = el('p', { className: 'form-error', attrs: { role: 'alert', hidden: '' } });
  const status = el('p', { className: 'visually-hidden', attrs: { role: 'status' } });
  const summary = el('div', { className: 'back-summary' });
  const list = el('div', { className: 'back-list' });
  const pageButton = (key, step) =>
    el('button', {
      className: 'button button--secondary',
      text: t(key),
      attrs: { type: 'button', 'data-i18n': key },
      on: {
        click: () => {
          offset = Math.max(0, offset + step);
          void load();
        },
      },
    });
  const previous = pageButton('admin.prevPage', -PAGE_SIZE);
  const next = pageButton('admin.nextPage', PAGE_SIZE);
  const pageInfo = el('p', {
    className: 'text-body-sm text-muted',
    attrs: { 'aria-live': 'polite' },
  });
  const heading = (key, className) =>
    el('h3', { className, text: t(key), attrs: { 'data-i18n': key } });

  container.replaceChildren(
    el('div', { className: 'admin-card__head' }, [
      el('h2', { className: 'admin-card__title', attrs: { id: 'back-title' } }, [
        el('span', { className: 'admin-card__icon', attrs: { 'aria-hidden': 'true' } }, [
          icon('insights'),
        ]),
        el('span', { text: t('admin.back.title'), attrs: { 'data-i18n': 'admin.back.title' } }),
      ]),
    ]),
    el('p', {
      className: 'admin-card__hint',
      text: t('admin.back.hint'),
      attrs: { 'data-i18n': 'admin.back.hint' },
    }),
    form,
    error,
    status,
    summary,
    heading('admin.back.studentsTitle', 'back-heading'),
    el('p', {
      className: 'admin-card__hint',
      text: t('admin.back.studentsHint'),
      attrs: { 'data-i18n': 'admin.back.studentsHint' },
    }),
    list,
    el('div', { className: 'admin-pager' }, [previous, pageInfo, next]),
  );

  function render() {
    if (!data) return;
    summary.replaceChildren(
      el('div', { className: 'admin-stats' }, [
        stat('admin.back.signedUp', data.signed_up, 'group', 'primary'),
        stat('admin.back.tookTest', data.took_test, 'school', 'success'),
        stat('admin.back.activeToday', data.active_today, 'verified_user', 'info'),
        stat('admin.back.active7', data.active_last_7_days, 'insights', 'warning'),
      ]),
      el('h3', { className: 'back-heading', text: t('admin.back.returnTitle') }),
      el('p', { className: 'admin-card__hint', text: t('admin.back.returnHint') }),
      table(
        'admin.back.returnTitle',
        ['admin.back.colMeasure', 'admin.back.colMeaning', 'admin.back.colCameBack'],
        data.came_back.map(returnRow),
      ),
      el('h3', { className: 'back-heading', text: t('admin.back.weeksTitle') }),
      el('p', { className: 'admin-card__hint', text: t('admin.back.weeksHint') }),
      table(
        'admin.back.weeksTitle',
        ['admin.back.colWeek', 'admin.back.colActive'],
        data.weeks.map(weekRow),
      ),
    );
    const { items, total } = data.students;
    list.replaceChildren(
      items.length
        ? table(
            'admin.back.studentsTitle',
            [
              'admin.back.colStudent',
              'admin.back.colStatus',
              'admin.back.colLastActive',
              'admin.back.colSignedUp',
              'admin.back.colDays',
              'admin.back.colTests',
            ],
            items.map(studentRow),
          )
        : el('p', { className: 'admin-empty', text: t('admin.back.nobody') }),
    );
    pageInfo.textContent = t('admin.pageInfo', {
      page: Math.floor(offset / PAGE_SIZE) + 1,
      pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      total,
    });
    previous.disabled = offset <= 0;
    next.disabled = offset + PAGE_SIZE >= total;
  }

  async function load({ announce = false } = {}) {
    const current = ++request; // only the newest answer may draw
    error.hidden = true;
    status.textContent = '';
    container.setAttribute('aria-busy', 'true');
    try {
      const params = new URLSearchParams({ ...query, limit: PAGE_SIZE, offset });
      const result = await apiRequest(`/admin/retention?${params}`);
      if (current !== request) return;
      data = result;
      from.value = data.from;
      to.value = data.to;
      render();
      if (announce) status.textContent = t('admin.back.updated', { count: data.signed_up });
    } catch (failure) {
      if (current !== request) return;
      error.textContent = errorMessage(failure);
      error.hidden = false;
    } finally {
      if (current === request) container.removeAttribute('aria-busy');
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (from.value > to.value) {
      error.textContent = t('admin.back.badPeriod');
      error.hidden = false;
      return;
    }
    query = { from: from.value, to: to.value };
    offset = 0;
    void load({ announce: true });
  });
  document.addEventListener('app:languagechange', render);
  await load();
}
