// Application shell shared by every signed-in page: top bar with pill navigation (desktop),
// navigation drawer (smaller screens), language picker and theme toggle. Pages contain empty <aside id="app-sidebar"> and
// <header id="app-topbar"> landmarks; this module fills them, so navigation is defined once.

import { hideTopbarOnScroll } from './topbar-scroll.js';
import { getUnreadMessageCount } from '../api/messages.js';
import { notifyNewMessages } from './message-toasts.js';
import { mountChatDock } from './chat-dock.js';
import { mountGlobalSearch } from './global-search.js';
import { mountNotificationsPanel } from './notifications-panel.js';
import { avatar } from './avatar.js';
import { createLanguageMenu } from './language-menu.js';
import { apiRequest } from '../api/client.js';
import {
  getLanguage,
  hasLanguagePreference,
  setLanguage,
  t,
  translatePage,
} from '../i18n/index.js';
import { followSystemTheme, getTheme, toggleTheme } from '../theme.js';
import { el, icon } from '../utils/dom.js';

// Exams come first. A group opens its first page and shows its pages as a second row of tabs;
// those pages carry the app--subnav class in their HTML so the header keeps its height.
const NAV_ITEMS = [
  { id: 'dashboard', href: '/', icon: 'dashboard', activeIcon: 'dashboard-fill' },
  { id: 'exams', href: '/exams.html', icon: 'school' },
  {
    id: 'practice',
    children: [
      { id: 'quizzes', href: '/quizzes.html', icon: 'quiz' },
      { id: 'flashcards', href: '/flashcards.html', icon: 'style' },
    ],
  },
  {
    id: 'materials',
    children: [
      { id: 'subjects', href: '/subjects.html', icon: 'menu_book' },
      { id: 'notes', href: '/notes.html', icon: 'description' },
    ],
  },
  { id: 'chat', href: '/chat.html', icon: 'forum' },
  { id: 'progress', href: '/progress.html', icon: 'insights' },
  {
    id: 'social',
    countId: 'messages',
    children: [
      { id: 'friends', href: '/friends.html', icon: 'group' },
      { id: 'messages', href: '/messages.html', icon: 'chat', countId: 'messages' },
      { id: 'competitions', href: '/competitions.html', icon: 'emoji_events' },
    ],
  },
];
const SETTINGS_ITEM = { id: 'settings', href: '/settings.html', icon: 'settings' };
const PROFILE_ITEM = { id: 'profile', href: '/profile.html', icon: 'badge' };
const ADMIN_ITEM = { id: 'admin', href: '/admin.html', icon: 'dns' };

// Matches the CSS breakpoint where navigation moves from the drawer to the top bar.
const wideScreen = window.matchMedia('(min-width: 1024px)');

/** Small unread counter next to a navigation item; filled in by watchUnreadMessages(). */
function navCount(id) {
  return el('span', { className: 'nav-count', attrs: { 'data-nav-count': id, hidden: '' } });
}

const UNREAD_POLL_MS = 10_000;

/**
 * Keep the Messages counter current and pop up new messages in the corner.
 * Pages may dispatch app:unreadchange after reading a thread to refresh at once.
 */
function watchUnreadMessages(user) {
  let previous = null;
  const update = async () => {
    if (document.hidden) return;
    let count;
    try {
      count = (await getUnreadMessageCount()).unread_count;
    } catch {
      return; // keep the last value if a poll fails
    }
    for (const badge of document.querySelectorAll('[data-nav-count="messages"]')) {
      badge.hidden = count === 0;
      badge.textContent = count > 99 ? '99+' : String(count);
      badge.setAttribute('aria-label', t('messages.unreadBadge', { count }));
    }
    if (previous === null || count > previous) {
      void notifyNewMessages(user, count);
      if (previous !== null) document.dispatchEvent(new CustomEvent('app:newmessage'));
    }
    previous = count;
  };
  void update();
  window.setInterval(update, UNREAD_POLL_MS);
  document.addEventListener('visibilitychange', () => void update());
  document.addEventListener('app:unreadchange', () => void update());
}

function navItem(item, activeId) {
  const label = el('span', {
    className: 'nav-link__label',
    attrs: { 'data-i18n': `nav.${item.id}` },
  });

  if (!item.href) {
    const placeholder = el(
      'span',
      {
        className: 'nav-link',
        attrs: { 'aria-disabled': 'true', 'data-i18n-attr': 'title:shell.comingSoonHint' },
      },
      [
        icon(item.icon),
        label,
        el('span', { className: 'badge', attrs: { 'data-i18n': 'shell.comingSoon' } }),
      ],
    );
    return el('li', {}, [placeholder]);
  }

  const isActive = item.id === activeId;
  const attrs = { href: item.href, 'data-i18n-attr': `title:nav.${item.id}` };
  if (isActive) attrs['aria-current'] = 'page';
  const link = el('a', { className: 'nav-link', attrs }, [
    icon(isActive ? (item.activeIcon ?? item.icon) : item.icon),
    label,
    item.countId ? navCount(item.countId) : null,
  ]);
  return el('li', {}, [link]);
}

/** One tab in the desktop navigation row. A group is current while any of its pages is open. */
function topNavItem(item, activeId) {
  const attrs = { href: item.href ?? item.children[0].href };
  if (item.id === activeId) attrs['aria-current'] = 'page';
  else if (item.children?.some((child) => child.id === activeId)) attrs['aria-current'] = 'true';
  return el('li', {}, [
    el('a', { className: 'topnav__link', attrs }, [
      el('span', { attrs: { 'data-i18n': `nav.${item.id}` } }),
      item.countId ? navCount(item.countId) : null,
    ]),
  ]);
}

/** Second row of tabs: the pages of the current group, or null outside a group. */
function createSubnav(activeId) {
  const group = NAV_ITEMS.find((item) => item.children?.some((child) => child.id === activeId));
  if (!group) return null;
  return el(
    'nav',
    { className: 'subnav', attrs: { 'data-i18n-attr': `aria-label:nav.${group.id}` } },
    [
      el(
        'ul',
        {},
        group.children.map((child) => {
          const attrs = { href: child.href };
          if (child.id === activeId) attrs['aria-current'] = 'page';
          return el('li', {}, [
            el('a', { attrs }, [
              el('span', { attrs: { 'data-i18n': `nav.${child.id}` } }),
              child.countId ? navCount(child.countId) : null,
            ]),
          ]);
        }),
      ),
    ],
  );
}

/** Drawer entries: a group is a small heading with its pages under it. */
function drawerItems(items, activeId) {
  return items.flatMap((item, index) => {
    if (!item.children) {
      const entry = navItem(item, activeId);
      if (items[index - 1]?.children) entry.classList.add('nav-list__after-group');
      return [entry];
    }
    return [
      el('li', { className: 'nav-list__heading', attrs: { 'data-i18n': `nav.${item.id}` } }),
      ...item.children.map((child) => navItem(child, activeId)),
    ];
  });
}

function createBrand() {
  return el('a', { className: 'brand', attrs: { href: '/' } }, [
    el('span', { className: 'brand__mark' }, [
      el('img', { attrs: { src: '/assets/logo-mark.png', alt: '', width: '36', height: '36' } }),
    ]),
    el('span', { className: 'brand__name', attrs: { 'data-i18n': 'app.name' } }),
  ]);
}

function createDrawer({ sidebar, column, backdrop }) {
  let menuButton = null;
  let isOpen = false;

  function open() {
    isOpen = true;
    sidebar.classList.add('is-open');
    backdrop.hidden = false;
    column.inert = true; // keyboard focus and screen readers stay inside the drawer
    menuButton?.setAttribute('aria-expanded', 'true');
    sidebar.querySelector('.sidebar__close')?.focus();
  }

  function close({ restoreFocus = true } = {}) {
    if (!isOpen) return;
    isOpen = false;
    sidebar.classList.remove('is-open');
    backdrop.hidden = true;
    column.inert = false;
    menuButton?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) menuButton?.focus();
  }

  backdrop.addEventListener('click', () => close());
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
  wideScreen.addEventListener('change', (event) => {
    if (event.matches) close({ restoreFocus: false });
  });

  return {
    open,
    close,
    setMenuButton(button) {
      menuButton = button;
    },
  };
}

function sidebarNavItems(user) {
  const items = [...NAV_ITEMS];
  if (user?.role === 'admin') items.push(ADMIN_ITEM);
  return items;
}

function buildSidebar(sidebar, activeNav, drawer, user) {
  const closeButton = el(
    'button',
    {
      className: 'icon-button sidebar__close',
      attrs: { type: 'button', 'data-i18n-attr': 'aria-label:shell.closeMenu' },
      on: { click: () => drawer.close() },
    },
    [icon('close')],
  );

  const brand = createBrand();

  const mainNav = el('nav', { attrs: { 'data-i18n-attr': 'aria-label:shell.mainMenu' } }, [
    el('ul', { className: 'nav-list' }, drawerItems(sidebarNavItems(user), activeNav)),
  ]);

  sidebar.replaceChildren(
    el('div', { className: 'sidebar__section' }, [
      el('div', { className: 'sidebar__brand' }, [brand, closeButton]),
      mainNav,
    ]),
    el('div', { className: 'sidebar__section sidebar__section--bottom' }, [
      el('ul', { className: 'nav-list' }, [
        navItem({ ...PROFILE_ITEM, href: ownProfileHref(user) }, activeNav),
        navItem(SETTINGS_ITEM, activeNav),
      ]),
    ]),
  );
}

/** Address of the signed-in person's own public profile page. */
function ownProfileHref(user) {
  return user?.username
    ? `${PROFILE_ITEM.href}?u=${encodeURIComponent(user.username)}`
    : PROFILE_ITEM.href;
}

/** The person's picture in the top bar: a link straight to their public profile. */
function createProfileLink(user, activeNav) {
  const attrs = {
    href: ownProfileHref(user),
    'data-i18n-attr': 'aria-label:shell.myProfile;title:shell.myProfile',
  };
  if (activeNav === PROFILE_ITEM.id) attrs['aria-current'] = 'page';
  const link = el('a', {
    className: `topbar__account${activeNav === PROFILE_ITEM.id ? ' is-current' : ''}`,
    attrs,
  });
  const render = (person) => {
    link.replaceChildren(
      person ? avatar(person, 'avatar--sm topbar__avatar') : icon('account_circle'),
    );
  };
  render(user);
  document.addEventListener('app:avatarchange', (event) => {
    if (user) {
      user.avatar_url = event.detail.avatar_url;
      render(user);
    }
  });
  return link;
}

/**
 * Save the interface language on the account: the server writes chat answers, diagrams and
 * generated study material in it. Failing to save only leaves the old account language.
 */
async function saveAccountLanguage(user, code) {
  if (!user || user.ui_language === code) return;
  const previous = user.ui_language;
  user.ui_language = code;
  try {
    await apiRequest('/account/profile', { method: 'PATCH', body: { ui_language: code } });
  } catch {
    user.ui_language = previous;
  }
}

/**
 * Line up the screen and account languages on page load. A language picked in this browser
 * wins (it is what the user sees); otherwise the screen follows the account.
 */
function syncAccountLanguage(user) {
  if (!user?.ui_language || user.ui_language === getLanguage()) return;
  if (hasLanguagePreference()) void saveAccountLanguage(user, getLanguage());
  else setLanguage(user.ui_language);
}

function buildTopbar(header, drawer, activeNav, user) {
  const menuButton = el(
    'button',
    {
      className: 'icon-button topbar__menu-button',
      attrs: {
        type: 'button',
        'aria-controls': 'app-sidebar',
        'aria-expanded': 'false',
        'data-i18n-attr': 'aria-label:shell.openMenu',
      },
      on: { click: () => drawer.open() },
    },
    [icon('menu')],
  );
  drawer.setMenuButton(menuButton);

  const languagePicker = createLanguageMenu({
    id: 'language',
    onChange: (code) => void saveAccountLanguage(user, code),
  });

  const themeButton = el('button', {
    className: 'icon-button',
    attrs: { type: 'button', id: 'theme-toggle' },
    on: { click: toggleTheme },
  });
  const renderThemeButton = () => {
    const isDark = getTheme() === 'dark';
    const label = t(isDark ? 'shell.themeToLight' : 'shell.themeToDark');
    themeButton.replaceChildren(icon(isDark ? 'light_mode' : 'dark_mode'));
    themeButton.setAttribute('aria-label', label);
    themeButton.title = label;
  };
  renderThemeButton();
  document.addEventListener('app:themechange', renderThemeButton);
  document.addEventListener('app:languagechange', renderThemeButton);

  const searchMount = el('div', { className: 'topbar__search' });
  mountGlobalSearch(searchMount);
  const notifMount = el('div', { className: 'topbar__notifications' });
  mountNotificationsPanel(notifMount);

  const profileLink = createProfileLink(user, activeNav);
  const settingsAttrs = {
    href: SETTINGS_ITEM.href,
    'data-i18n-attr': 'aria-label:nav.settings;title:nav.settings',
  };
  if (activeNav === SETTINGS_ITEM.id) settingsAttrs['aria-current'] = 'page';
  const settingsLink = el(
    'a',
    { className: 'icon-button topbar__settings', attrs: settingsAttrs },
    [icon('settings')],
  );

  const topNav = el(
    'nav',
    { className: 'topbar__nav', attrs: { 'data-i18n-attr': 'aria-label:shell.mainMenu' } },
    [
      el('div', { className: 'topbar__nav-inner' }, [
        el(
          'ul',
          { className: 'topnav' },
          sidebarNavItems(user).map((item) => topNavItem(item, activeNav)),
        ),
      ]),
    ],
  );

  header.replaceChildren(
    el('div', { className: 'topbar__inner' }, [
      menuButton,
      el('a', { className: 'topbar__bird', attrs: { href: '/', 'aria-label': 'GiLu' } }, [
        el('img', {
          attrs: { src: '/assets/logo-mark.png', alt: '', width: '34', height: '34' },
        }),
      ]),
      el('div', { className: 'topbar__brand' }, [createBrand()]),
      searchMount,
      el('div', { className: 'topbar__actions' }, [
        notifMount,
        languagePicker,
        themeButton,
        settingsLink,
        profileLink,
      ]),
    ]),
    topNav,
    ...[createSubnav(activeNav)].filter(Boolean),
  );
}

/**
 * Render the shell around the current page and translate the page.
 * @param {object} options
 * @param {string} options.activeNav - Id of the current navigation item, e.g. 'dashboard'.
 * @param {string} options.titleKey - Translation key for the document title.
 * @param {object} [options.user] - Signed-in user (role used for the admin nav link).
 */
export function mountAppShell({ activeNav, titleKey, user = null }) {
  const sidebar = document.getElementById('app-sidebar');
  const header = document.getElementById('app-topbar');
  const column = document.querySelector('.app__column');
  const backdrop = el('div', { className: 'drawer-backdrop', attrs: { hidden: '' } });
  sidebar.before(backdrop);

  syncAccountLanguage(user);
  const drawer = createDrawer({ sidebar, column, backdrop });
  buildSidebar(sidebar, activeNav, drawer, user);
  buildTopbar(header, drawer, activeNav, user);
  hideTopbarOnScroll(header, sidebar);

  const renderTitle = () => {
    document.title = t(titleKey);
  };
  renderTitle();
  document.addEventListener('app:languagechange', renderTitle);

  translatePage();
  followSystemTheme();
  if (user) {
    mountChatDock(user);
    watchUnreadMessages(user);
  }
}
