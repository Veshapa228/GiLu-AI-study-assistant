// Someone's profile page (profile.html?u=username; your own without ?u): picture, name,
// "about me", what they are studying and a few study stats, plus friend and message actions.

import { requireAuth } from '../api/auth.js';
import { getProfile } from '../api/profiles.js';
import { acceptFriendRequest, removeFriendship, sendFriendRequest } from '../api/social.js';
import { mountAppShell } from '../components/app-shell.js';
import { avatar } from '../components/avatar.js';
import { openChat } from '../components/chat-dock.js';
import { getLanguage, t } from '../i18n/index.js';
import { el, icon, setBusy } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';
import { dateFormat } from '../utils/format.js';

const root = document.getElementById('profile-root');
const errorEl = document.getElementById('profile-error');

const user = await requireAuth();
const requested = new URLSearchParams(window.location.search).get('u');
const username = (requested ?? user.username ?? '').replace(/^@/, '');
// "My profile" is the current page only on your own profile.
const ownProfile = username.toLowerCase() === (user.username ?? '').toLowerCase();
mountAppShell({ activeNav: ownProfile ? 'profile' : '', titleKey: 'profile.documentTitle', user });

let profile = null;
let loadError = null;

function showError(message) {
  errorEl.textContent = message;
  errorEl.hidden = !message;
}

function formatMonth(value) {
  return dateFormat(getLanguage() === 'ka' ? 'ka' : 'en-GB', {
    month: 'long',
    year: 'numeric',
  }).format(new Date(value));
}

async function act(button, action) {
  showError('');
  setBusy(button, true);
  try {
    await action();
    await load();
  } catch (error) {
    setBusy(button, false);
    showError(errorMessage(error));
  }
}

function actionButton(label, iconName, variant, onClick) {
  const button = el(
    'button',
    { className: `button button--${variant}`, attrs: { type: 'button' } },
    [icon(iconName, 'icon--sm'), el('span', { text: label })],
  );
  button.addEventListener('click', () => void onClick(button));
  return button;
}

function relationActions() {
  const { relation, friendship_id: friendshipId } = profile;
  const person = profile.user;
  if (relation === 'self') {
    return [
      el(
        'a',
        { className: 'button button--secondary', attrs: { href: '/settings.html#profile' } },
        [icon('edit', 'icon--sm'), el('span', { text: t('profile.edit') })],
      ),
    ];
  }
  const message = actionButton(t('profile.message'), 'chat', 'secondary', () =>
    openChat({ userId: person.id }),
  );
  if (relation === 'friends') {
    return [
      el('span', { className: 'profile-hero__badge' }, [
        icon('check_circle', 'icon--sm'),
        el('span', { text: t('profile.friends') }),
      ]),
      message,
    ];
  }
  if (relation === 'request_sent') {
    return [
      actionButton(t('profile.requestSent'), 'schedule', 'secondary', (button) =>
        act(button, () => removeFriendship(friendshipId)),
      ),
    ];
  }
  if (relation === 'request_received') {
    return [
      actionButton(t('profile.acceptRequest'), 'how_to_reg', 'primary', (button) =>
        act(button, () => acceptFriendRequest(friendshipId)),
      ),
    ];
  }
  return person.username
    ? [
        actionButton(t('profile.addFriend'), 'person_add', 'primary', (button) =>
          act(button, () => sendFriendRequest(person.username)),
        ),
      ]
    : [];
}

function hero() {
  const person = profile.user;
  const details = [];
  if (person.username) {
    details.push(el('span', { className: 'profile-hero__handle', text: `@${person.username}` }));
  }
  if (profile.member_since) {
    details.push(
      el('span', { className: 'profile-hero__since' }, [
        icon('calendar_today', 'icon--sm'),
        el('span', { text: t('profile.memberSince', { date: formatMonth(profile.member_since) }) }),
      ]),
    );
  }
  return el('section', { className: 'card profile-hero' }, [
    el('div', { className: 'profile-hero__cover', attrs: { 'aria-hidden': 'true' } }, [
      el('img', {
        className: 'profile-hero__cover-bird',
        attrs: { src: '/assets/logo-mark.png', alt: '' },
      }),
    ]),
    el('div', { className: 'profile-hero__main' }, [
      avatar(person, 'avatar--xl profile-hero__avatar'),
      el('div', { className: 'profile-hero__names' }, [
        el('h1', { className: 'profile-hero__name', text: person.display_name }),
        el('div', { className: 'profile-hero__details' }, details),
      ]),
      el('div', { className: 'profile-hero__actions' }, relationActions()),
    ]),
    profile.bio
      ? el('p', { className: 'profile-hero__bio', text: profile.bio })
      : profile.relation === 'self'
        ? el('p', { className: 'profile-hero__bio profile-hero__bio--empty' }, [
            el('span', { text: `${t('profile.noBioSelf')} ` }),
            el('a', { attrs: { href: '/settings.html#profile' }, text: t('profile.addBio') }),
          ])
        : null,
  ]);
}

function statTile(iconName, value, label, tone) {
  return el('li', { className: `profile-stat profile-stat--${tone}` }, [
    el('span', { className: 'profile-stat__icon' }, [icon(iconName)]),
    el('span', { className: 'profile-stat__value', text: String(value) }),
    el('span', { className: 'profile-stat__label', text: label }),
  ]);
}

function statsSection() {
  const s = profile.stats;
  return el(
    'section',
    { className: 'card profile-section', attrs: { 'aria-labelledby': 'profile-stats' } },
    [
      el('h2', { attrs: { id: 'profile-stats' }, text: t('profile.statsTitle') }),
      el('ul', { className: 'profile-stats', attrs: { role: 'list' } }, [
        statTile('local_fire_department', s.streak_days, t('profile.stat.streak'), 'streak'),
        statTile('emoji_events', s.competitions_won, t('profile.stat.won'), 'gold'),
        statTile('sports_esports', s.competitions_played, t('profile.stat.played'), 'blue'),
        statTile('description', s.notes, t('profile.stat.notes'), 'green'),
        statTile('quiz', s.quizzes, t('profile.stat.quizzes'), 'purple'),
        statTile('style', s.decks, t('profile.stat.decks'), 'teal'),
      ]),
    ],
  );
}

function subjectsSection() {
  const own = profile.relation === 'self';
  let content;
  if (profile.subjects.length) {
    content = el(
      'ul',
      { className: 'profile-subjects', attrs: { role: 'list' } },
      profile.subjects.map((subject) =>
        el('li', { className: 'profile-subject' }, [
          el('span', { className: 'profile-subject__icon' }, [icon('menu_book')]),
          el('div', { className: 'profile-subject__text' }, [
            el('span', { className: 'profile-subject__name', text: subject.name }),
            subject.description
              ? el('span', { className: 'profile-subject__desc', text: subject.description })
              : null,
            el('span', {
              className: 'profile-subject__count',
              text: t('profile.documents', { count: subject.document_count }),
            }),
          ]),
        ]),
      ),
    );
  } else {
    content = el('p', { className: 'profile-section__empty' }, [
      el('span', { text: own ? `${t('profile.noSubjectsSelf')} ` : t('profile.noSubjects') }),
      own
        ? el('a', {
            attrs: { href: '/settings.html#profile' },
            text: t('profile.chooseSubjects'),
          })
        : null,
    ]);
  }
  return el(
    'section',
    { className: 'card profile-section', attrs: { 'aria-labelledby': 'profile-studying' } },
    [el('h2', { attrs: { id: 'profile-studying' }, text: t('profile.studyingTitle') }), content],
  );
}

function lockedSection() {
  return el('section', { className: 'card profile-locked' }, [
    el('span', { className: 'profile-locked__icon' }, [icon('lock')]),
    el('h2', { text: t('profile.lockedTitle') }),
    el('p', {
      className: 'text-muted',
      text: t('profile.lockedText', { name: profile.user.display_name }),
    }),
  ]);
}

function renderMissing() {
  root.replaceChildren(
    el('section', { className: 'card profile-locked' }, [
      el('img', {
        className: 'profile-locked__bird',
        attrs: { src: '/assets/logo-mark.png', alt: '', width: '64', height: '64' },
      }),
      el('h1', { text: t('profile.missingTitle') }),
      el('p', { className: 'text-muted', text: t('profile.missingText') }),
      el('a', {
        className: 'button button--primary',
        attrs: { href: '/friends.html' },
        text: t('profile.findFriends'),
      }),
    ]),
  );
}

function render() {
  root.removeAttribute('aria-busy');
  if (!profile) {
    if (loadError) renderMissing();
    return;
  }
  document.title = `${profile.user.display_name} — GiLu`;
  const sections = [hero()];
  if (profile.visible) {
    sections.push(el('div', { className: 'profile-grid' }, [subjectsSection(), statsSection()]));
  } else {
    sections.push(lockedSection());
  }
  root.replaceChildren(...sections);
}

async function load() {
  try {
    profile = await getProfile(username);
    loadError = null;
  } catch (error) {
    profile = null;
    loadError = error;
  }
  render();
}

if (!username) {
  loadError = new Error('no username');
  render();
} else {
  await load();
}
document.addEventListener('app:languagechange', render);
