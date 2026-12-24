// The "stop reminders" link in reminder emails. Opening the page changes nothing (mail scanners
// open links by themselves); only the button does.

import { ApiError } from '../api/client.js';
import { stopReminders } from '../api/reminders.js';
import { mountAuthShell } from '../components/auth-shell.js';
import { detectLanguage, hasLanguagePreference, setLanguage, t } from '../i18n/index.js';
import { setBusy } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';

const params = new URLSearchParams(window.location.search);
const token = params.get('token');

// The email's language, unless this browser already has its own choice.
setLanguage(hasLanguagePreference() ? detectLanguage() : params.get('lang'));
mountAuthShell({ titleKey: 'reminders.documentTitle' });

const text = document.getElementById('stop-text');
const button = document.getElementById('stop-button');
const status = document.getElementById('stop-status');

function finish(key) {
  text.hidden = true;
  button.hidden = true;
  status.dataset.i18n = key; // keeps the message translated if the language changes
  status.textContent = t(key);
}

if (!token) finish('reminders.stopBadLink');

button.addEventListener('click', async () => {
  delete status.dataset.i18n;
  status.textContent = '';
  setBusy(button, true);
  try {
    await stopReminders(token);
    finish('reminders.stopped');
    status.focus();
  } catch (error) {
    setBusy(button, false);
    // An unknown or damaged token: trying again would not help.
    if (error instanceof ApiError && (error.status === 404 || error.status === 422)) {
      finish('reminders.stopBadLink');
      status.focus();
    } else {
      status.textContent = errorMessage(error);
    }
  }
});
