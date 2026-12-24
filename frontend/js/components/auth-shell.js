// Shared layout for the signed-out pages (log in, register, password reset, email verification).
// Pages contain an empty <aside id="auth-hero"> and <div id="auth-toolbar">; this module fills
// them so the brand panel, language picker and theme toggle match the signed-in app shell.

import { createLanguageMenu } from './language-menu.js';
import { deskPaper } from './paper.js';
import { t, translatePage } from '../i18n/index.js';
import { followSystemTheme, getTheme, toggleTheme } from '../theme.js';
import { el, icon } from '../utils/dom.js';

function buildHero(hero) {
  const brand = el('a', { className: 'brand', attrs: { href: '/' } }, [
    el('span', { className: 'brand__mark' }, [
      el('img', { attrs: { src: '/assets/logo-mark.png', alt: '', width: '36', height: '36' } }),
    ]),
    el('span', { className: 'brand__name', attrs: { 'data-i18n': 'app.name' } }),
  ]);

  let desk = deskPaper();
  document.addEventListener('app:languagechange', () => {
    const next = deskPaper();
    desk.replaceWith(next);
    desk = next;
  });

  hero.replaceChildren(
    el('div', { className: 'auth-hero__content' }, [
      brand,
      el('div', { className: 'auth-hero__copy' }, [
        el('p', { className: 'auth-hero__title', attrs: { 'data-i18n': 'authHero.title' } }),
        el('p', { className: 'auth-hero__subtitle', attrs: { 'data-i18n': 'authHero.subtitle' } }),
      ]),
      desk,
    ]),
  );
}

function buildToolbar(toolbar) {
  const themeButton = el('button', {
    className: 'icon-button',
    attrs: { type: 'button', id: 'auth-theme-toggle' },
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

  toolbar.replaceChildren(createLanguageMenu({ id: 'auth-language' }), themeButton);
}

/** Wire "Show / Hide" buttons placed next to password inputs (data-reveal-for="input-id"). */
function enhancePasswordFields() {
  for (const button of document.querySelectorAll('[data-reveal-for]')) {
    const input = document.getElementById(button.dataset.revealFor);
    const label = button.querySelector('[data-i18n]');
    if (!input || !label) continue;
    button.addEventListener('click', () => {
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      button.setAttribute('aria-pressed', String(reveal));
      label.dataset.i18n = reveal ? 'auth.revealHide' : 'auth.revealShow';
      label.textContent = t(label.dataset.i18n);
      input.focus();
    });
  }
}

// Keep in sync with the server policy: Settings.password_min_length (default 12) and the
// 128-character maximum in schemas/auth.py. The server stays the authority; this is guidance.
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

/**
 * Check a password against the policy.
 * @param {string} password
 * @returns {string|null} A translated error message, or null when the password is acceptable.
 */
export function passwordProblem(password) {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return t('auth.passwordTooShort', { min: PASSWORD_MIN_LENGTH });
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return t('auth.passwordTooLong', { max: PASSWORD_MAX_LENGTH });
  }
  return null;
}

/** Character classes used: lowercase, uppercase, digits, other symbols (0–4). */
function varietyScore(password) {
  return [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((pattern) => pattern.test(password))
    .length;
}

/** 0 = empty, 1 = too short, 2 = fair, 3 = good, 4 = strong. */
function strengthLevel(password) {
  if (!password) return 0;
  if (password.length < PASSWORD_MIN_LENGTH) return 1;
  const score = varietyScore(password) + (password.length >= 16 ? 1 : 0);
  if (score >= 4) return 4;
  if (score >= 3) return 3;
  return 2;
}

const STRENGTH_KEYS = [
  '',
  'auth.strengthTooShort',
  'auth.strengthFair',
  'auth.strengthGood',
  'auth.strengthStrong',
];

function ruleItem(id) {
  const status = el('span', { className: 'visually-hidden' });
  const text = el('span', { className: 'password-rules__text' });
  const item = el('li', { className: 'password-rules__item', attrs: { 'data-rule': id } }, [
    el('span', { className: 'password-rules__icon' }),
    text,
    status,
  ]);
  return { item, text, status };
}

/**
 * Replace each [data-password-rules-for] hint with a live checklist and strength meter.
 * Optional data-password-confirm="input-id" adds a "passwords match" rule.
 */
function enhancePasswordRules() {
  for (const container of document.querySelectorAll('[data-password-rules-for]')) {
    const input = document.getElementById(container.dataset.passwordRulesFor);
    const confirm = container.dataset.passwordConfirm
      ? document.getElementById(container.dataset.passwordConfirm)
      : null;
    if (!input) continue;

    const segments = [1, 2, 3, 4].map(() =>
      el('span', { className: 'password-strength__segment' }),
    );
    const meter = el('div', { className: 'password-strength', attrs: { 'aria-hidden': 'true' } }, [
      el('div', { className: 'password-strength__bar' }, segments),
      el('span', { className: 'password-strength__label' }),
    ]);
    const length = ruleItem('length');
    const count = el('span', { className: 'password-rules__count tabular-nums' });
    length.item.append(count);
    const mix = ruleItem('mix');
    mix.item.classList.add('password-rules__item--optional');
    const match = confirm ? ruleItem('match') : null;
    const list = el(
      'ul',
      { className: 'password-rules__list' },
      [length.item, mix.item, match?.item].filter(Boolean),
    );
    container.replaceChildren(meter, list);

    const setRule = (rule, met) => {
      rule.item.classList.toggle('is-met', met);
      rule.status.textContent = `, ${t(met ? 'auth.ruleMet' : 'auth.ruleNotMet')}`;
    };

    const render = () => {
      const value = input.value;
      const level = strengthLevel(value);
      container.dataset.strength = String(level);
      segments.forEach((segment, index) => segment.classList.toggle('is-on', index < level));
      meter.querySelector('.password-strength__label').textContent = level
        ? t('auth.strength', { level: t(STRENGTH_KEYS[level]) })
        : '';

      length.text.textContent = t('auth.ruleLength', { min: PASSWORD_MIN_LENGTH });
      // A counter only while the minimum is not reached; the check mark says the rest.
      count.textContent =
        value.length < PASSWORD_MIN_LENGTH ? `${value.length}/${PASSWORD_MIN_LENGTH}` : '';
      setRule(length, value.length >= PASSWORD_MIN_LENGTH && value.length <= PASSWORD_MAX_LENGTH);
      mix.text.textContent = t('auth.ruleMix');
      setRule(mix, varietyScore(value) >= 3);
      if (match && confirm) {
        match.text.textContent = t('auth.ruleMatch');
        setRule(match, value.length > 0 && value === confirm.value);
      }
    };

    input.addEventListener('input', render);
    confirm?.addEventListener('input', render);
    document.addEventListener('app:languagechange', render);
    render();
  }
}

// The auth pages import setBusy from here; it lives in dom.js so app pages can share it.
export { setBusy } from '../utils/dom.js';

/**
 * Render the signed-out layout and translate the page.
 * @param {object} options
 * @param {string} [options.titleKey] - Translation key for the document title.
 */
/** Terms and Privacy links at the foot of the card on the sign-in and sign-up pages. */
function buildLegalLinks() {
  const page = document.querySelector('.auth-page .auth-card');
  if (!page || page.querySelector('.auth-legal')) return;
  const link = (href, key) => el('a', { attrs: { href, 'data-i18n': key }, text: t(key) });
  page.append(
    el('nav', { className: 'auth-legal', attrs: { 'aria-label': 'Legal' } }, [
      link('/terms.html', 'terms.title'),
      link('/privacy.html', 'privacy.title'),
    ]),
  );
}

export function mountAuthShell({ titleKey } = {}) {
  const hero = document.getElementById('auth-hero');
  const toolbar = document.getElementById('auth-toolbar');
  if (hero) buildHero(hero);
  if (toolbar) buildToolbar(toolbar);
  enhancePasswordFields();
  enhancePasswordRules();
  buildLegalLinks();

  if (titleKey) {
    const renderTitle = () => {
      document.title = t(titleKey);
    };
    renderTitle();
    document.addEventListener('app:languagechange', renderTitle);
  }

  translatePage();
  followSystemTheme();
}
