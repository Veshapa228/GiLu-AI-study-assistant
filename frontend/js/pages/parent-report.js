// The page behind the links in the parent's emails. No account is needed: the token in the link
// is the key. Opening it changes nothing (mail scanners open links by themselves); only the
// buttons do.

import { ApiError } from '../api/client.js';
import { confirmReports, getParentLink, stopReports } from '../api/parent-report.js';
import { mountAuthShell } from '../components/auth-shell.js';
import { detectLanguage, hasLanguagePreference, setLanguage, t } from '../i18n/index.js';
import { el, setBusy } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';

const params = new URLSearchParams(window.location.search);
const token = params.get('token') ?? '';
const wantsStop = params.get('action') === 'stop';

setLanguage(detectLanguage());
mountAuthShell({ titleKey: 'parentReport.pageDocumentTitle' });

const title = document.getElementById('parent-title');
const text = document.getElementById('parent-text');
const actions = document.getElementById('parent-actions');
const errorText = document.getElementById('parent-error');

let link = null;
let badLink = false;

function showError(message) {
  errorText.className = `parent-report__message${message ? ' form-error' : ''}`;
  errorText.textContent = message;
}

function failed(error) {
  // An unknown or damaged token: trying again would not help.
  if (error instanceof ApiError && (error.status === 404 || error.status === 422)) {
    badLink = true;
    showError('');
    render();
  } else {
    showError(errorMessage(error));
  }
}

function button(key, action, primary) {
  return el('button', {
    className: `button button--block ${primary ? 'button--primary' : 'button--secondary'}`,
    text: t(key),
    attrs: { type: 'button' },
    on: {
      click: async (event) => {
        const pressed = event.currentTarget;
        showError('');
        setBusy(pressed, true);
        try {
          link = await action(token);
          render();
          title.focus();
        } catch (error) {
          setBusy(pressed, false);
          failed(error);
        }
      },
    },
  });
}

function render() {
  let lines;
  let buttons = [];
  if (badLink) {
    lines = [t('parentReport.badLink')];
  } else if (!link) {
    return;
  } else {
    const name = link.student_name;
    if (link.status === 'stopped') {
      lines = [t('parentReport.pageStopped', { name })];
    } else if (link.status === 'active') {
      lines = [
        t('parentReport.pageStudent', { name }),
        t(wantsStop ? 'parentReport.pageStopAsk' : 'parentReport.pageActive'),
      ];
      buttons = [button('parentReport.pageStop', stopReports, wantsStop)];
    } else {
      lines = [
        t('parentReport.pageStudent', { name }),
        t('parentReport.pageOffer'),
        t('parentReport.pageLater'),
      ];
      const yes = button('parentReport.pageYes', confirmReports, !wantsStop);
      const no = button('parentReport.pageNo', stopReports, wantsStop);
      buttons = wantsStop ? [no, yes] : [yes, no];
    }
  }
  text.replaceChildren(...lines.map((line) => el('p', { text: line })));
  actions.replaceChildren(...buttons);
}

document.addEventListener('app:languagechange', render);

try {
  link = await getParentLink(token);
  // The email's language, unless this browser already has its own choice.
  if (!hasLanguagePreference()) setLanguage(link.language);
  render();
} catch (error) {
  text.replaceChildren();
  failed(error);
}
