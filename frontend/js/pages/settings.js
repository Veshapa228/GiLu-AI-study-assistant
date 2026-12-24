import { logout, requireAuth } from '../api/auth.js';
import { apiRequest, ApiError } from '../api/client.js';
import { mountAppShell } from '../components/app-shell.js';
import { mountReminderSetting } from '../components/study-reminders.js';
import { getLanguage, setLanguage, t } from '../i18n/index.js';
import { errorMessage } from '../utils/errors.js';
import { confirmAction } from '../components/confirm-dialog.js';
import { mountParentReport } from '../components/parent-report.js';
import { initPublicProfile } from './account-public-profile.js';
import { el } from '../utils/dom.js';
import { avatar, profileHref } from '../components/avatar.js';
import { getPreference, setPreference } from '../preferences.js';
import { dateFormat } from '../utils/format.js';
import { getTextSize, getThemePreference, setTextSize, setThemePreference } from '../theme.js';

const profileForm = document.getElementById('profile-form');
const passwordForm = document.getElementById('password-form');
const deleteForm = document.getElementById('delete-form');
const profileEmail = document.getElementById('profile-email');
const profileMessage = document.getElementById('profile-message');
const passwordMessage = document.getElementById('password-message');
const deleteMessage = document.getElementById('delete-message');
const usageChat = document.getElementById('usage-chat');
const usageEmbedding = document.getElementById('usage-embedding');
const usageWebSearch = document.getElementById('usage-web-search');
const usageMessage = document.getElementById('usage-message');
const logoutButton = document.getElementById('settings-logout');

logoutButton.addEventListener('click', async () => {
  logoutButton.disabled = true;
  try {
    await logout();
  } catch {
    // The session may already be gone; go to the login page either way.
  }
  window.location.assign('/login.html');
});

function showFieldMessage(element, text, kind) {
  element.textContent = text;
  element.className = kind === 'success' ? 'form-success' : 'form-error';
  element.hidden = !text;
}

async function changePassword(current_password, new_password) {
  return apiRequest('/account/password', {
    method: 'PATCH',
    body: { current_password, new_password },
  });
}

async function updateProfile(changes) {
  return apiRequest('/account/profile', { method: 'PATCH', body: changes });
}

async function deleteAccount(password) {
  return apiRequest('/account', { method: 'DELETE', body: { password } });
}

function fillProfile(user) {
  profileEmail.value = user.email;
  document.getElementById('profile-username').value = user.username ?? '';
  profileForm.display_name.value = user.display_name;
}

function formatTokens(value) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
}

function fillUsageBucket(element, bucket) {
  if (bucket.unlimited) {
    element.textContent = t('account.usageUnlimited', { used: formatTokens(bucket.used) });
    return;
  }
  element.textContent = t('account.usageUsedOf', {
    used: formatTokens(bucket.used),
    limit: formatTokens(bucket.limit),
  });
}

async function loadUsage() {
  try {
    const data = await apiRequest('/account/usage');
    fillUsageBucket(usageChat, data.chat);
    fillUsageBucket(usageEmbedding, data.embedding);
    if (data.web_search?.unlimited) {
      fillUsageBucket(usageWebSearch, data.web_search);
    } else if (data.web_search) {
      usageWebSearch.textContent = t('account.usageSearchesOf', {
        used: formatTokens(data.web_search.used),
        limit: formatTokens(data.web_search.limit),
      });
    }
    usageMessage.hidden = true;
  } catch (error) {
    usageMessage.hidden = false;
    usageMessage.textContent = error instanceof ApiError ? errorMessage(error) : t('error.generic');
  }
}

async function init() {
  const user = await requireAuth();
  mountAppShell({ activeNav: 'settings', titleKey: 'settings.documentTitle', user });
  setUpSections();
  fillMe(user);
  setUpContact();
  fillProfile(user);
  applyPasswordState(user);
  setUpAppearance(user);
  setUpSwitches();
  void mountReminderSetting(document.getElementById('study-reminders'));
  void loadConnectedApps();
  void mountParentReport(document.getElementById('parent-report'));
  await Promise.all([initPublicProfile(), loadUsage()]);
}

/** Accounts created with Google have no password yet: no "current password" is asked for. */
function applyPasswordState(user) {
  if (user.has_password !== false) return;
  document.getElementById('password-google-note').hidden = false;
  const title = document.getElementById('password-title');
  title.dataset.i18n = 'account.setPasswordTitle';
  title.textContent = t('account.setPasswordTitle');
  const submit = document.querySelector('#password-form [type="submit"]');
  submit.dataset.i18n = 'account.setPasswordSubmit';
  submit.textContent = t('account.setPasswordSubmit');
  for (const id of ['password-current-field', 'delete-password-field']) {
    const field = document.getElementById(id);
    field.hidden = true;
    field.querySelector('input').required = false;
  }
}

profileForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showFieldMessage(profileMessage, '', 'success');

  const display_name = profileForm.display_name.value.trim();
  const button = profileForm.querySelector('[type="submit"]');
  button.disabled = true;
  try {
    const data = await updateProfile({ display_name });
    fillProfile(data.user);
    showFieldMessage(profileMessage, t('account.profileSaved'), 'success');
  } catch (error) {
    showFieldMessage(
      profileMessage,
      error instanceof ApiError ? errorMessage(error) : t('error.generic'),
      'error',
    );
  } finally {
    button.disabled = false;
  }
});

passwordForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showFieldMessage(passwordMessage, '', 'success');

  const current_password = passwordForm.current_password.value;
  const new_password = passwordForm.new_password.value;
  const button = passwordForm.querySelector('[type="submit"]');
  button.disabled = true;
  try {
    await changePassword(current_password, new_password);
    window.location.assign('/login.html');
  } catch (error) {
    showFieldMessage(
      passwordMessage,
      error instanceof ApiError ? errorMessage(error) : t('error.generic'),
      'error',
    );
    button.disabled = false;
  }
});

deleteForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (
    !(await confirmAction(t('account.deleteConfirm'), { confirmLabel: t('account.deleteSubmit') }))
  )
    return;
  showFieldMessage(deleteMessage, '', 'success');

  const password = deleteForm.password.value;
  const button = deleteForm.querySelector('[type="submit"]');
  button.disabled = true;
  try {
    await deleteAccount(password);
    window.location.assign('/login.html');
  } catch (error) {
    showFieldMessage(
      deleteMessage,
      error instanceof ApiError ? errorMessage(error) : t('error.generic'),
      'error',
    );
    button.disabled = false;
  }
});

// --- sections -----------------------------------------------------------------------------

const SECTIONS = [
  'account',
  'profile',
  'parent',
  'appearance',
  'notifications',
  'study',
  'apps',
  'usage',
  'privacy',
  'contact',
  'about',
];

// Phones show the sections as a list first (like the settings of most phone apps); opening one
// shows only that section, with a back arrow. Wider screens keep the menu beside the section.
const narrowScreen = window.matchMedia('(max-width: 899px)');

/** Show one section at a time; the address (#account, #profile…) says which. */
function setUpSections() {
  const root = document.querySelector('.settings');
  let openedFromList = false;
  let listScroll = 0;
  window.history.scrollRestoration = 'manual';
  // Back on the list: where the person left it. A section: its top.
  const scrollIntoPlace = () => {
    window.scrollTo({ top: root.dataset.view === 'list' ? listScroll : 0, behavior: 'instant' });
  };
  const show = () => {
    const wanted = window.location.hash.slice(1);
    const known = SECTIONS.includes(wanted);
    const listView = narrowScreen.matches && !known;
    const section = known ? wanted : 'account';
    root.dataset.view = listView ? 'list' : 'detail';
    document.body.classList.toggle('settings-open', narrowScreen.matches && !listView);
    for (const panel of document.querySelectorAll('.settings__panel')) {
      panel.hidden = listView || panel.dataset.section !== section;
    }
    for (const tab of document.querySelectorAll('.settings__tab')) {
      const current = !listView && tab.dataset.section === section;
      tab.classList.toggle('is-current', current);
      if (current) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
  };
  for (const tab of document.querySelectorAll('.settings__tab')) {
    tab.addEventListener('click', () => {
      openedFromList = root.dataset.view === 'list';
      if (openedFromList) listScroll = window.scrollY;
    });
  }
  for (const back of document.querySelectorAll('.settings__back')) {
    back.addEventListener('click', (event) => {
      event.preventDefault();
      if (openedFromList) {
        window.history.back();
        return;
      }
      window.history.replaceState(null, '', window.location.pathname);
      show();
      scrollIntoPlace();
    });
  }
  window.addEventListener('hashchange', () => {
    show();
    scrollIntoPlace();
  });
  narrowScreen.addEventListener('change', show);
  show();
}

/** The person's picture, name and username at the top of the menu, linking to their profile. */
function fillMe(user) {
  document.getElementById('settings-me-avatar').replaceChildren(avatar(user, 'avatar--lg'));
  document.getElementById('settings-me-name').textContent = user.display_name;
  document.getElementById('settings-me-handle').textContent = user.username
    ? `@${user.username}`
    : user.email;
  const href = profileHref(user);
  if (href) document.getElementById('settings-me').href = href;
}

function setUpContact() {
  const button = document.getElementById('contact-copy');
  const message = document.getElementById('contact-message');
  const address = document.getElementById('contact-email').textContent.trim();
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(address);
      message.textContent = t('settings.contactCopied');
    } catch {
      message.textContent = address;
    }
    message.hidden = false;
  });
}

// --- appearance -----------------------------------------------------------------------------

function setUpAppearance(user) {
  const themeInputs = document.querySelectorAll('input[name="theme"]');
  const renderTheme = () => {
    const choice = getThemePreference();
    for (const input of themeInputs) input.checked = input.value === choice;
  };
  for (const input of themeInputs) {
    input.addEventListener('change', () => setThemePreference(input.value));
  }
  document.addEventListener('app:themechange', renderTheme);
  renderTheme();

  for (const input of document.querySelectorAll('input[name="text-size"]')) {
    input.checked = input.value === getTextSize();
    input.addEventListener('change', () => setTextSize(input.value));
  }

  const select = document.getElementById('settings-language');
  const languageMessage = document.getElementById('language-message');
  select.value = getLanguage();
  document.addEventListener('app:languagechange', () => {
    select.value = getLanguage();
  });
  select.addEventListener('change', async () => {
    const ui_language = select.value;
    setLanguage(ui_language);
    showFieldMessage(languageMessage, '', 'success');
    try {
      const data = await updateProfile({ ui_language });
      user.ui_language = data.user.ui_language;
    } catch (error) {
      showFieldMessage(
        languageMessage,
        error instanceof ApiError ? errorMessage(error) : t('error.generic'),
        'error',
      );
    }
  });
}

// --- device preferences ---------------------------------------------------------------------

function setUpSwitches() {
  const switches = {
    'pref-message-popups': 'messagePopups',
    'pref-chat-windows': 'chatWindows',
    'pref-web-search-default': 'webSearchDefault',
  };
  for (const [id, name] of Object.entries(switches)) {
    const input = document.getElementById(id);
    input.checked = getPreference(name);
    input.addEventListener('change', () => setPreference(name, input.checked));
  }
}

// --- connected apps (MCP) ------------------------------------------------------------------

function formatDate(iso) {
  return dateFormat(getLanguage(), { dateStyle: 'medium' }).format(new Date(iso));
}

async function loadConnectedApps() {
  const urlInput = document.getElementById('mcp-url');
  const copyButton = document.getElementById('mcp-url-copy');
  const list = document.getElementById('apps-list');
  const empty = document.getElementById('apps-empty');
  const appsMessage = document.getElementById('apps-message');
  urlInput.value = `${window.location.origin}/mcp`;
  copyButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(urlInput.value);
      copyButton.textContent = t('apps.copied');
    } catch {
      urlInput.select();
    }
  });

  let items = [];
  const render = () => {
    empty.hidden = items.length > 0;
    list.replaceChildren(
      ...items.map((item) =>
        el('li', { className: 'settings-apps__item' }, [
          el('div', { className: 'settings-apps__text' }, [
            el('span', { className: 'settings-apps__name', text: item.client_name }),
            el('span', {
              className: 'form-hint',
              text: item.last_used_at
                ? t('apps.connectedUsed', {
                    date: formatDate(item.connected_at),
                    used: formatDate(item.last_used_at),
                  })
                : t('apps.connectedOn', { date: formatDate(item.connected_at) }),
            }),
          ]),
          el('button', {
            className: 'button button--secondary button--sm',
            text: t('apps.disconnect'),
            attrs: { type: 'button' },
            on: {
              click: async () => {
                const ok = await confirmAction(
                  t('apps.disconnectConfirm', { app: item.client_name }),
                  {
                    confirmLabel: t('apps.disconnect'),
                  },
                );
                if (!ok) return;
                try {
                  await apiRequest(`/oauth/connections/${item.id}`, { method: 'DELETE' });
                  items = items.filter((other) => other.id !== item.id);
                  render();
                } catch (error) {
                  showFieldMessage(
                    appsMessage,
                    error instanceof ApiError ? errorMessage(error) : t('error.generic'),
                    'error',
                  );
                }
              },
            },
          }),
        ]),
      ),
    );
  };
  document.addEventListener('app:languagechange', render);
  try {
    const data = await apiRequest('/oauth/connections');
    urlInput.value = data.mcp_url;
    items = data.items;
    render();
  } catch (error) {
    showFieldMessage(
      appsMessage,
      error instanceof ApiError ? errorMessage(error) : t('error.generic'),
      'error',
    );
  }
}

init();
