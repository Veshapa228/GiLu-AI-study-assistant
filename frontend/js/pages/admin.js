import { requireAuth } from '../api/auth.js';
import { apiRequest, ApiError } from '../api/client.js';
import { listMessageReports, resolveMessageReport } from '../api/messages.js';
import { mountAppShell } from '../components/app-shell.js';
import { mountComingBack } from '../components/coming-back.js';
import { getLanguage, t } from '../i18n/index.js';
import { el, icon, setBusy } from '../utils/dom.js';
import { avatar } from '../components/share-dialog.js';
import { errorMessage } from '../utils/errors.js';
import { chooseOption, confirmAction } from '../components/confirm-dialog.js';
import { formatDateTime } from '../utils/format.js';

const PAGE_SIZE = 20;

const forbiddenEl = document.getElementById('admin-forbidden');
const contentEl = document.getElementById('admin-content');
const usageGrid = document.getElementById('usage-grid');
const tableHost = document.getElementById('users-table-host');
const listError = document.getElementById('admin-list-error');
const pageInfo = document.getElementById('admin-page-info');
const prevButton = document.getElementById('admin-prev');
const nextButton = document.getElementById('admin-next');

let currentUserId = null; // the signed-in admin: their own row gets no actions

const searchInput = document.getElementById('admin-search');
const filterButtons = [...document.querySelectorAll('[data-user-filter]')];

/** @type {{ offset: number, total: number, query: string, filter: string, request: number }} */
const pager = { offset: 0, total: 0, query: '', filter: 'all', request: 0 };

async function fetchUsage() {
  return apiRequest('/admin/usage');
}

async function fetchUsers(offset) {
  const params = new URLSearchParams({
    limit: String(PAGE_SIZE),
    offset: String(offset),
    filter: pager.filter,
  });
  if (pager.query) params.set('q', pager.query);
  return apiRequest(`/admin/users?${params}`);
}

async function setUserActive(userId, is_active) {
  return apiRequest(`/admin/users/${userId}`, { method: 'PATCH', body: { is_active } });
}

async function banUser(userId, days) {
  return apiRequest(`/admin/users/${userId}/ban`, { method: 'POST', body: { days } });
}

/** True while a temporary ban is running. */
function isBanned(user) {
  return Boolean(user.banned_until) && new Date(user.banned_until) > new Date();
}

/**
 * Ask how long to ban someone. Resolves to { days } (null days = permanent) or null if cancelled.
 * @param {string} name
 */
async function pickBanDuration(name) {
  const choice = await chooseOption(
    t('admin.banQuestion'),
    [
      { value: '1', label: t('admin.ban1') },
      { value: '7', label: t('admin.ban7') },
      { value: '30', label: t('admin.ban30') },
      { value: 'permanent', label: t('admin.banPermanent') },
    ],
    { confirmLabel: t('admin.ban'), title: t('admin.banTitle', { name }) },
  );
  if (choice === null) return null;
  return { days: choice === 'permanent' ? null : Number(choice) };
}

async function setUserRole(userId, role) {
  return apiRequest(`/admin/users/${userId}/role`, { method: 'PATCH', body: { role } });
}

async function deleteUser(userId) {
  return apiRequest(`/admin/users/${userId}`, { method: 'DELETE' });
}

function usageCard(labelKey, value, iconName, tone) {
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

function renderUsage(stats) {
  usageGrid.replaceChildren(
    usageCard('admin.usersTotal', stats.users_total, 'group', 'primary'),
    usageCard('admin.usersActive', stats.users_active, 'verified_user', 'success'),
    usageCard('admin.usersVerified', stats.users_verified, 'mark_email_read', 'info'),
    usageCard('admin.usersAdmin', stats.users_admin, 'admin_panel_settings', 'warning'),
  );
}

function rolePill(role) {
  const admin = role === 'admin';
  return el(
    'span',
    { className: `admin-pill admin-pill--${admin ? 'admin' : 'user'}` },
    admin
      ? [icon('admin_panel_settings', 'icon--sm'), el('span', { text: t('admin.roleAdmin') })]
      : [el('span', { text: t('admin.roleUser') })],
  );
}

function statusPill(user) {
  const tone = !user.is_active ? 'banned' : isBanned(user) ? 'paused' : 'active';
  return el('span', { className: `admin-pill admin-pill--${tone}` }, [
    el('span', { className: 'admin-pill__dot', attrs: { 'aria-hidden': 'true' } }),
    el('span', { text: statusLabel(user) }),
  ]);
}

function statusLabel(user) {
  if (!user.is_active) return t('admin.statusBanned');
  if (isBanned(user)) {
    return t('admin.statusBannedUntil', {
      date: formatDateTime(new Date(user.banned_until), getLanguage()),
    });
  }
  return t('admin.statusActive');
}

async function refreshUsers() {
  // Typing quickly starts several requests: only the newest one may draw the table.
  const request = ++pager.request;
  listError.hidden = true;
  prevButton.disabled = true;
  nextButton.disabled = true;
  tableHost.setAttribute('aria-busy', 'true');
  try {
    const data = await fetchUsers(pager.offset);
    if (request !== pager.request) return;
    pager.total = data.total;
    renderTable(data.items);
    renderPager();
  } catch (error) {
    if (request !== pager.request) return;
    listError.textContent = error instanceof ApiError ? errorMessage(error) : t('error.generic');
    listError.hidden = false;
    tableHost.replaceChildren();
  } finally {
    if (request === pager.request) finishRefresh();
  }
}

function finishRefresh() {
  tableHost.removeAttribute('aria-busy');
  prevButton.disabled = pager.offset <= 0;
  const maxOffset = Math.max(0, Math.ceil(pager.total / PAGE_SIZE) - 1) * PAGE_SIZE;
  nextButton.disabled = pager.offset >= maxOffset || pager.total === 0;
}

function renderPager() {
  const page = Math.floor(pager.offset / PAGE_SIZE) + 1;
  const pages = Math.max(1, Math.ceil(pager.total / PAGE_SIZE));
  pageInfo.textContent = t('admin.pageInfo', { page, pages, total: pager.total });
}

function actionButton(labelKey, onClick, { iconName, variant = 'secondary' } = {}) {
  return el(
    'button',
    {
      className: `button button--${variant} button--sm admin-action`,
      attrs: { type: 'button' },
      on: { click: onClick },
    },
    [iconName ? icon(iconName, 'icon--sm') : null, el('span', { text: t(labelKey) })],
  );
}

/** Run an admin action, then refresh the list; show any error above the table. */
async function runUserAction(action) {
  try {
    await action();
    await refreshUsers();
  } catch (error) {
    listError.textContent = error instanceof ApiError ? errorMessage(error) : t('error.generic');
    listError.hidden = false;
  }
}

function userActions(user) {
  if (user.id === currentUserId) {
    return [el('span', { className: 'admin-you', text: t('admin.you') })];
  }
  const actions = [];
  if (user.is_active && !isBanned(user)) {
    actions.push(
      actionButton(
        'admin.ban',
        async () => {
          const ban = await pickBanDuration(user.display_name);
          if (ban) await runUserAction(() => banUser(user.id, ban.days));
        },
        { iconName: 'block' },
      ),
    );
  } else {
    actions.push(
      actionButton(
        'admin.unban',
        async () => {
          const ok = await confirmAction(t('admin.confirmUnban'), {
            confirmLabel: t('admin.unban'),
            danger: false,
          });
          if (ok) await runUserAction(() => setUserActive(user.id, true));
        },
        { iconName: 'check_circle' },
      ),
    );
  }
  if (user.role === 'admin') {
    actions.push(
      actionButton('admin.demoteAdmin', async () => {
        const ok = await confirmAction(t('admin.confirmDemote'), {
          confirmLabel: t('admin.demoteAdmin'),
        });
        if (ok) await runUserAction(() => setUserRole(user.id, 'user'));
      }),
    );
  } else {
    actions.push(
      actionButton('admin.promoteAdmin', async () => {
        const ok = await confirmAction(t('admin.confirmPromote'), {
          confirmLabel: t('admin.promoteAdmin'),
          danger: false,
        });
        if (ok) await runUserAction(() => setUserRole(user.id, 'admin'));
      }),
    );
  }
  actions.push(
    el(
      'button',
      {
        className: 'admin-delete',
        attrs: {
          type: 'button',
          'aria-label': t('admin.deleteUserNamed', { name: user.display_name }),
          title: t('admin.deleteUser'),
        },
        on: {
          click: async () => {
            const ok = await confirmAction(t('admin.confirmDelete'), {
              confirmLabel: t('common.delete'),
            });
            if (!ok) return;
            await runUserAction(async () => {
              await deleteUser(user.id);
              if (pager.offset > 0 && pager.offset >= pager.total - 1) {
                pager.offset = Math.max(0, pager.offset - PAGE_SIZE);
              }
            });
          },
        },
      },
      [icon('delete', 'icon--sm')],
    ),
  );
  return actions;
}

function renderTable(users) {
  const head = el('thead', {}, [
    el('tr', {}, [
      el('th', { attrs: { scope: 'col' }, text: t('admin.colUser') }),
      el('th', { attrs: { scope: 'col' }, text: t('admin.colRole') }),
      el('th', { attrs: { scope: 'col' }, text: t('admin.colStatus') }),
      el('th', { className: 'admin-table__actions-head', attrs: { scope: 'col' } }, [
        el('span', { className: 'visually-hidden', text: t('admin.colActions') }),
      ]),
    ]),
  ]);

  const body = el(
    'tbody',
    {},
    users.map((user) =>
      el('tr', { className: user.id === currentUserId ? 'is-self' : '' }, [
        el('td', {}, [
          el('div', { className: 'admin-user' }, [
            avatar(user),
            el('div', { className: 'admin-user__names' }, [
              el('span', { className: 'admin-user__name', text: user.display_name }),
              el('span', { className: 'admin-user__email', text: user.email }),
            ]),
          ]),
        ]),
        el('td', {}, [rolePill(user.role)]),
        el('td', {}, [statusPill(user)]),
        el('td', {}, [el('div', { className: 'admin-table__actions' }, userActions(user))]),
      ]),
    ),
  );

  if (!users.length) {
    tableHost.replaceChildren(
      el('p', { className: 'admin-empty admin-empty--search' }, [
        el('span', { className: 'admin-empty__icon admin-empty__icon--muted' }, [icon('search')]),
        el('span', {
          text: t(pager.query || pager.filter !== 'all' ? 'admin.noMatches' : 'admin.noUsers'),
        }),
      ]),
    );
    return;
  }

  const table = el('table', { className: 'admin-table' }, [head, body]);
  tableHost.replaceChildren(table);
}

/** Show the first page for a new search or filter. */
function applySearch() {
  pager.offset = 0;
  refreshUsers();
}

let searchTimer = 0;
searchInput.addEventListener('input', () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    const query = searchInput.value.trim();
    if (query === pager.query) return;
    pager.query = query;
    applySearch();
  }, 250);
});

searchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && searchInput.value) {
    searchInput.value = '';
    searchInput.dispatchEvent(new Event('input'));
  }
});

for (const button of filterButtons) {
  button.addEventListener('click', () => {
    if (button.dataset.userFilter === pager.filter) return;
    pager.filter = button.dataset.userFilter || 'all';
    for (const other of filterButtons) {
      other.setAttribute('aria-pressed', String(other === button));
    }
    applySearch();
  });
}

prevButton.addEventListener('click', () => {
  pager.offset = Math.max(0, pager.offset - PAGE_SIZE);
  refreshUsers();
});

nextButton.addEventListener('click', () => {
  pager.offset += PAGE_SIZE;
  refreshUsers();
});

document.addEventListener('app:languagechange', () => {
  if (!contentEl.hidden) {
    refreshUsers();
    fetchUsage()
      .then(renderUsage)
      .catch(() => {});
  }
});

const reportsList = document.getElementById('reports-list');
const reportsCount = document.getElementById('reports-count');
const reportsError = document.getElementById('reports-error');
let lastReports = [];

function personLabel(user) {
  return user.username ? `${user.display_name} (@${user.username})` : user.display_name;
}

function renderReports(items) {
  lastReports = items;
  reportsCount.textContent = items.length ? String(items.length) : '';
  reportsCount.hidden = !items.length;
  if (!items.length) {
    reportsList.replaceChildren(
      el('li', { className: 'admin-empty' }, [
        el('span', { className: 'admin-empty__icon', attrs: { 'aria-hidden': 'true' } }, [
          icon('check_circle'),
        ]),
        el('span', { text: t('admin.reportsEmpty') }),
      ]),
    );
    return;
  }
  reportsList.replaceChildren(
    ...items.map((report) => {
      const resolve = (action, ask) => async (event) => {
        const button = event.currentTarget;
        const extra = ask ? await ask() : {};
        if (extra === null) return; // cancelled
        reportsError.hidden = true;
        setBusy(button, true);
        try {
          await resolveMessageReport(report.id, action, extra);
          await refreshReports();
          await refreshUsers();
        } catch (error) {
          reportsError.textContent = errorMessage(error);
          reportsError.hidden = false;
          setBusy(button, false);
        }
      };
      return el('li', { className: 'report-item' }, [
        el('div', { className: 'report-item__head' }, [
          avatar(report.sender),
          el('div', { className: 'report-item__who' }, [
            el('span', { className: 'report-item__sender', text: personLabel(report.sender) }),
            el('span', {
              className: 'report-item__meta',
              text: t('admin.reportMetaShort', {
                reporter: personLabel(report.reporter),
                count: report.report_count,
              }),
            }),
          ]),
          el('span', { className: 'report-item__flag', attrs: { 'aria-hidden': 'true' } }, [
            icon('flag', 'icon--sm'),
          ]),
        ]),
        el('blockquote', {
          className: 'report-item__message',
          text: report.message.deleted ? t('messages.deleted') : report.message.body,
        }),
        report.reason
          ? el('p', {
              className: 'report-item__reason',
              text: t('admin.reportReason', { reason: report.reason }),
            })
          : null,
        el('div', { className: 'report-item__actions' }, [
          el('button', {
            className: 'button button--secondary button--sm',
            attrs: { type: 'button' },
            text: t('admin.reportDismiss'),
            on: { click: resolve('dismiss') },
          }),
          el('button', {
            className: 'button button--secondary button--sm',
            attrs: { type: 'button' },
            text: t('admin.reportDelete'),
            on: { click: resolve('delete_message') },
          }),
          el('button', {
            className: 'button button--danger button--sm',
            attrs: { type: 'button' },
            text: t('admin.reportBan'),
            on: {
              click: resolve('ban_sender', async () => {
                const ban = await pickBanDuration(report.sender.display_name);
                return ban && { ban_days: ban.days };
              }),
            },
          }),
          el('button', {
            className: 'button button--danger button--sm',
            attrs: { type: 'button' },
            text: t('admin.reportDeleteAccount'),
            on: {
              click: resolve('delete_account', async () => {
                const ok = await confirmAction(
                  t('admin.confirmDeleteSender', { name: report.sender.display_name }),
                  { confirmLabel: t('admin.reportDeleteAccount') },
                );
                return ok ? {} : null;
              }),
            },
          }),
        ]),
      ]);
    }),
  );
}

async function refreshReports() {
  try {
    renderReports((await listMessageReports()).items);
  } catch (error) {
    reportsError.textContent = errorMessage(error);
    reportsError.hidden = false;
  }
}

document.addEventListener('app:languagechange', () => renderReports(lastReports));

async function init() {
  const user = await requireAuth();
  currentUserId = user.id;
  mountAppShell({ activeNav: 'admin', titleKey: 'admin.documentTitle', user });

  if (user.role !== 'admin') {
    forbiddenEl.hidden = false;
    return;
  }

  contentEl.hidden = false;
  void mountComingBack(document.getElementById('coming-back'));
  try {
    renderUsage(await fetchUsage());
  } catch (error) {
    listError.textContent = error instanceof ApiError ? errorMessage(error) : t('error.generic');
    listError.hidden = false;
  }
  await Promise.all([refreshUsers(), refreshReports()]);
}

init();
