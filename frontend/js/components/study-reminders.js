// Reminder emails: the switch in Settings and the one-time question. Both only save the choice;
// the server decides when an email is due.

import { getReminderSetting, saveReminderSetting } from '../api/reminders.js';
import { t } from '../i18n/index.js';
import { el, setBusy } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';

/** The card with the switch, for the notification settings. */
export async function mountReminderSetting(container) {
  const input = el('input', {
    className: 'settings-switch__input',
    attrs: {
      id: 'pref-study-reminders',
      type: 'checkbox',
      role: 'switch',
      'aria-describedby': 'pref-study-reminders-hint',
    },
  });
  input.disabled = true; // until the saved choice is known
  const message = el('p', { className: 'form-hint', attrs: { role: 'status' } });
  const show = (text, failed = false) => {
    message.className = failed ? 'form-error' : 'form-hint';
    message.textContent = text;
  };

  container.replaceChildren(
    el('section', { className: 'card', attrs: { 'aria-labelledby': 'reminders-title' } }, [
      el('h3', {
        className: 'settings__card-title',
        text: t('reminders.title'),
        attrs: { id: 'reminders-title', 'data-i18n': 'reminders.title' },
      }),
      el('div', { className: 'settings-switch' }, [
        el('div', { className: 'settings-switch__text' }, [
          el('label', {
            text: t('reminders.switch'),
            attrs: { for: 'pref-study-reminders', 'data-i18n': 'reminders.switch' },
          }),
          el('p', {
            className: 'form-hint',
            text: t('reminders.switchHint'),
            attrs: { id: 'pref-study-reminders-hint', 'data-i18n': 'reminders.switchHint' },
          }),
        ]),
        input,
      ]),
      message,
    ]),
  );
  document.addEventListener('app:languagechange', () => show(''));

  input.addEventListener('change', async () => {
    const enabled = input.checked;
    input.disabled = true;
    show('');
    try {
      await saveReminderSetting(enabled);
      show(t(enabled ? 'reminders.savedOn' : 'reminders.savedOff'));
    } catch (error) {
      input.checked = !enabled;
      show(errorMessage(error), true);
    } finally {
      input.disabled = false;
      input.focus();
    }
  });

  try {
    input.checked = (await getReminderSetting()).enabled === true;
    input.disabled = false;
  } catch (error) {
    show(errorMessage(error), true);
  }
}

/**
 * Ask once whether GiLu may send reminders. Shows nothing when the student already answered (or
 * the answer cannot be loaded), and goes away after an answer.
 */
export async function mountReminderPrompt(container) {
  try {
    if ((await getReminderSetting()).enabled !== null) return;
  } catch {
    return; // not worth an error on the page; it is asked again next time
  }

  const error = el('p', { className: 'form-error', attrs: { role: 'alert', hidden: '' } });
  const buttons = [
    [true, 'reminders.yes'],
    [false, 'reminders.no'],
  ].map(([enabled, key]) => {
    const button = el('button', {
      className: 'button button--secondary button--sm',
      text: t(key),
      attrs: { type: 'button', 'data-i18n': key },
    });
    button.addEventListener('click', () => void answer(enabled, button));
    return button;
  });
  const card = el(
    'section',
    { className: 'card reminder-prompt', attrs: { 'aria-labelledby': 'reminder-prompt-title' } },
    [
      el('p', {
        className: 'reminder-prompt__question',
        text: t('reminders.question'),
        attrs: { id: 'reminder-prompt-title', 'data-i18n': 'reminders.question' },
      }),
      el('div', { className: 'reminder-prompt__actions' }, buttons),
      error,
    ],
  );
  // Stays on the page after the question has gone, so the result is announced.
  const status = el('p', { className: 'visually-hidden', attrs: { role: 'status' } });

  async function answer(enabled, button) {
    error.hidden = true;
    for (const other of buttons) other.disabled = true;
    setBusy(button, true);
    try {
      await saveReminderSetting(enabled);
      card.remove();
      status.textContent = t(enabled ? 'reminders.savedOn' : 'reminders.savedOff');
      // The pressed button is gone: keep keyboard users near where they were.
      document.getElementById('main')?.focus({ preventScroll: true });
    } catch (failure) {
      setBusy(button, false);
      for (const other of buttons) other.disabled = false;
      error.textContent = errorMessage(failure);
      error.hidden = false;
    }
  }

  container.replaceChildren(card, status);
}
