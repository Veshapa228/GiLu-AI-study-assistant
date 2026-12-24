// Settings → Weekly report to a parent: invite one parent, see whether they agreed, and read
// the report they get. The server builds the report's text, so the preview is the real one.

import {
  getParent,
  getReportPreview,
  removeParent,
  resendInvitation,
  saveParent,
} from '../api/parent-report.js';
import { getLanguage, LANGUAGES, t } from '../i18n/index.js';
import { el, setBusy } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';
import { dateFormat } from '../utils/format.js';
import { confirmAction } from './confirm-dialog.js';

function formatDate(iso) {
  const language = getLanguage() === 'ka' ? 'ka' : 'en-GB';
  return dateFormat(language, { dateStyle: 'long' }).format(new Date(iso));
}

/** @param {HTMLElement} container - Filled with the two cards. */
export async function mountParentReport(container) {
  let parent = null;
  let editing = false;
  // What is typed in the form, kept when the page is drawn again in another language.
  let draft = { email: '', language: 'ka' };

  const title = el('h3', {
    className: 'settings__card-title parent-report__title',
    attrs: { id: 'parent-report-title', tabindex: '-1' },
  });
  const body = el('div', { className: 'parent-report' });
  // Always on the page, so screen readers announce every new text.
  const message = el('p', { className: 'parent-report__message', attrs: { role: 'status' } });
  const preview = el('div', { className: 'parent-report__preview' });
  const previewButton = el('button', {
    className: 'button button--secondary',
    attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'parent-report-preview' },
    on: { click: () => void togglePreview() },
  });
  preview.id = 'parent-report-preview';
  preview.hidden = true;
  const previewMessage = el('p', {
    className: 'parent-report__message',
    attrs: { role: 'status' },
  });
  const previewTitle = el('h3', {
    className: 'settings__card-title',
    attrs: { id: 'parent-report-preview-title' },
  });
  const previewHint = el('p', { className: 'form-hint' });

  container.replaceChildren(
    el('section', { className: 'card', attrs: { 'aria-labelledby': 'parent-report-title' } }, [
      title,
      body,
      message,
    ]),
    el(
      'section',
      { className: 'card', attrs: { 'aria-labelledby': 'parent-report-preview-title' } },
      [
        previewTitle,
        previewHint,
        el('div', { className: 'form-actions' }, [previewButton]),
        previewMessage,
        preview,
      ],
    ),
  );

  function show(element, text, kind = 'success') {
    element.className = `parent-report__message${text ? ` form-${kind}` : ''}`;
    element.textContent = text;
  }

  /** Run one action of a button; draws the card again when it worked. */
  async function run(button, action, doneText) {
    show(message, '');
    setBusy(button, true);
    try {
      parent = await action();
    } catch (error) {
      setBusy(button, false);
      show(message, errorMessage(error), 'error');
      return;
    }
    editing = false;
    draft = { email: parent.email ?? '', language: parent.language ?? 'ka' };
    closePreview(); // it may be in the other language now
    render();
    show(message, doneText());
    title.focus(); // the pressed button is gone
  }

  function button(key, onClick, className = 'button--secondary') {
    return el('button', {
      className: `button ${className}`,
      text: t(key),
      attrs: { type: 'button' },
      on: { click: onClick },
    });
  }

  function form() {
    const invited = parent.status !== 'none';
    const email = el('input', {
      attrs: {
        id: 'parent-email',
        type: 'email',
        required: '',
        maxlength: '320',
        autocomplete: 'off',
        'aria-describedby': 'parent-email-hint',
      },
      on: { input: () => (draft.email = email.value) },
    });
    email.value = draft.email;
    const language = el(
      'select',
      {
        attrs: { id: 'parent-language' },
        on: {
          change: () => {
            draft.language = language.value;
            closePreview();
          },
        },
      },
      LANGUAGES.map(({ code, name }) =>
        el('option', { text: name, attrs: { value: code, lang: code } }),
      ),
    );
    language.value = draft.language;
    const submit = el('button', {
      className: 'button button--primary',
      text: t(invited ? 'parentReport.save' : 'parentReport.invite'),
      attrs: { type: 'submit' },
    });
    return el(
      'form',
      {
        className: 'auth-form',
        on: {
          submit: (event) => {
            event.preventDefault();
            const before = parent;
            void run(
              submit,
              () => saveParent(email.value.trim(), language.value),
              () =>
                parent.email === before.email
                  ? t('parentReport.saved')
                  : t('parentReport.invited', { email: parent.email }),
            );
          },
        },
      },
      [
        el('div', { className: 'form-field' }, [
          el('label', { text: t('parentReport.emailLabel'), attrs: { for: 'parent-email' } }),
          email,
          el('p', {
            className: 'form-hint',
            text: t(invited ? 'parentReport.changeHint' : 'parentReport.emailHint'),
            attrs: { id: 'parent-email-hint' },
          }),
        ]),
        el('div', { className: 'form-field' }, [
          el('label', { text: t('parentReport.languageLabel'), attrs: { for: 'parent-language' } }),
          language,
        ]),
        el('div', { className: 'form-actions' }, [
          submit,
          invited &&
            button('common.cancel', () => {
              editing = false;
              draft = { email: parent.email, language: parent.language };
              closePreview();
              render();
              title.focus();
            }),
        ]),
      ],
    );
  }

  function details() {
    const { status, email } = parent;
    const lines = [t(`parentReport.${status}Text`)];
    if (status === 'pending' && parent.invited_at) {
      lines.push(t('parentReport.sentOn', { date: formatDate(parent.invited_at) }));
    }
    if (status === 'active' && parent.last_report_at) {
      lines.push(t('parentReport.lastReport', { date: formatDate(parent.last_report_at) }));
    }
    return [
      el('div', { className: 'parent-report__who' }, [
        el('span', { className: 'parent-report__email', text: email }),
        el('span', {
          className: status === 'active' ? 'status-pill' : 'badge',
          text: t(`parentReport.${status}`),
        }),
      ]),
      ...lines.map((text) => el('p', { text })),
      el('div', { className: 'form-actions' }, [
        status === 'pending' &&
          button('parentReport.resend', (event) =>
            run(event.currentTarget, resendInvitation, () => t('parentReport.resent')),
          ),
        button('parentReport.change', () => {
          editing = true;
          show(message, '');
          render();
          document.getElementById('parent-email').focus();
        }),
        button(
          'parentReport.remove',
          (event) => void remove(event.currentTarget),
          'button--danger',
        ),
      ]),
    ];
  }

  async function remove(removeButton) {
    const sure = await confirmAction(t('parentReport.removeConfirm'), {
      confirmLabel: t('parentReport.remove'),
    });
    if (!sure) return;
    await run(
      removeButton,
      async () => {
        await removeParent();
        return { status: 'none' };
      },
      () => t('parentReport.removed'),
    );
  }

  function render() {
    title.textContent = t('parentReport.title');
    previewTitle.textContent = t('parentReport.previewTitle');
    previewHint.textContent = t('parentReport.previewHint');
    renderPreviewButton();
    if (!parent) return;
    const intro = parent.status === 'none' && el('p', { text: t('parentReport.intro') });
    const content = parent.status === 'none' || editing ? [form()] : details();
    body.replaceChildren(...[intro, ...content].filter(Boolean));
  }

  // --- Preview ---

  function renderPreviewButton() {
    previewButton.textContent = t(
      preview.hidden ? 'parentReport.previewShow' : 'parentReport.previewHide',
    );
    previewButton.setAttribute('aria-expanded', String(!preview.hidden));
  }

  function closePreview() {
    preview.hidden = true;
    preview.replaceChildren();
    show(previewMessage, '');
    renderPreviewButton();
  }

  async function togglePreview() {
    if (!preview.hidden) {
      closePreview();
      return;
    }
    show(previewMessage, '');
    setBusy(previewButton, true);
    try {
      const language = draft.language;
      const report = await getReportPreview(language);
      if (language !== draft.language) return; // changed while loading
      preview.lang = report.language;
      preview.replaceChildren(
        el('p', { className: 'parent-report__heading', text: report.heading }),
        el('p', { text: report.period }),
        ...report.sections.map((section) =>
          el('section', {}, [
            el('h4', { text: section.title }),
            ...section.paragraphs.map((text) => el('p', { text })),
            section.items.length > 0 &&
              el(
                'ul',
                {},
                section.items.map((text) => el('li', { text })),
              ),
          ]),
        ),
      );
      preview.hidden = false;
      renderPreviewButton();
    } catch (error) {
      show(previewMessage, errorMessage(error), 'error');
    } finally {
      setBusy(previewButton, false);
    }
  }

  document.addEventListener('app:languagechange', () => {
    show(message, '');
    render();
  });
  render();
  try {
    parent = await getParent();
    if (parent.status !== 'none') draft = { email: parent.email, language: parent.language };
    render();
  } catch (error) {
    show(message, errorMessage(error), 'error');
  }
}
