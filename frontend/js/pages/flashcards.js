import { requireAuth } from '../api/auth.js';
import { createDeck, deleteDeck, listDecks, reviewCard, reviewSession } from '../api/study.js';
import { mountAppShell } from '../components/app-shell.js';
import { shareButton } from '../components/share-dialog.js';
import { createGenerateDialog, openFromLink } from '../components/generate-dialog.js';
import { t } from '../i18n/index.js';
import { renderMathText } from '../utils/math.js';
import { el, emptyState, icon } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';
import { confirmAction } from '../components/confirm-dialog.js';

const listEl = document.getElementById('decks-list');
const panelEl = document.getElementById('review-panel');
const errorEl = document.getElementById('flashcards-error');
const generateButton = document.getElementById('generate-deck');

/** @type {Array<object>} */
let queue = [];
let showingBack = false;
let sessionTotal = 0;
let knownCount = 0;
let busy = false;

const generator = createGenerateDialog({
  kind: 'deck',
  onGenerate: async ({ subjectId, documentId, count, language }) => {
    await createDeck(subjectId, documentId, count, language);
    await load();
  },
});

function showError(message) {
  errorEl.textContent = message;
  errorEl.hidden = !message;
}

async function load() {
  const data = await listDecks();
  if (!data.items.length) {
    listEl.replaceChildren(
      emptyState({
        title: t('flashcards.emptyTitle'),
        text: t('flashcards.empty'),
        action: el(
          'button',
          {
            className: 'button button--primary',
            attrs: { type: 'button' },
            on: { click: () => void generator.open() },
          },
          [t('flashcards.generate')],
        ),
      }),
    );
    return;
  }
  listEl.replaceChildren(
    ...data.items.map((deck) =>
      el('article', { className: 'study-card' }, [
        el('h2', { className: 'study-card__title', text: deck.title }),
        el('p', {
          className: 'text-body-sm text-muted',
          text: t('flashcards.unlearnedCount', {
            unlearned: deck.unlearned_count,
            total: deck.card_count,
          }),
        }),
        el('div', { className: 'study-card__actions' }, [
          el(
            'button',
            {
              className: 'button button--primary button--sm',
              attrs: { type: 'button' },
              on: { click: () => void startReview(deck.id, false) },
            },
            [t('flashcards.start')],
          ),
          el(
            'button',
            {
              className: 'button button--secondary button--sm',
              attrs: {
                type: 'button',
                ...(deck.unlearned_count === 0
                  ? { disabled: '', title: t('flashcards.allLearned') }
                  : {}),
              },
              on: { click: () => void startReview(deck.id, true) },
            },
            [t('flashcards.practiceUnlearned')],
          ),
          shareButton({ itemType: 'deck', itemId: deck.id, title: deck.title }),
          el(
            'button',
            {
              className: 'button button--secondary button--sm',
              attrs: { type: 'button' },
              on: {
                click: async () => {
                  if (
                    !(await confirmAction(t('flashcards.deleteConfirm'), {
                      confirmLabel: t('common.delete'),
                    }))
                  )
                    return;
                  try {
                    await deleteDeck(deck.id);
                    await load();
                  } catch (error) {
                    showError(errorMessage(error));
                  }
                },
              },
            },
            [t('flashcards.delete')],
          ),
        ]),
      ]),
    ),
  );
}

function closeReview() {
  panelEl.hidden = true;
  panelEl.replaceChildren();
  queue = [];
  // Cards marked during the review change the decks' "not learned yet" counts.
  void load().catch((error) => showError(errorMessage(error)));
}

function progressBar(done, total) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  return el(
    'div',
    {
      className: 'study-progress',
      attrs: {
        role: 'progressbar',
        'aria-valuemin': '0',
        'aria-valuemax': String(total),
        'aria-valuenow': String(done),
      },
    },
    [el('span', { className: 'study-progress__bar', style: { width: `${percent}%` } })],
  );
}

function logoBird(className) {
  return el('img', {
    className,
    attrs: { src: '/assets/logo-mark.png', alt: '', width: '64', height: '64', draggable: 'false' },
  });
}

function renderDone() {
  panelEl.replaceChildren(
    el('section', { className: 'flash-review flash-review--done' }, [
      logoBird('flash-done__bird'),
      el('h2', { className: 'flash-done__title', text: t('flashcards.sessionDone') }),
      el('p', {
        className: 'text-body-md text-muted',
        text: t('flashcards.sessionSummary', { known: knownCount, total: sessionTotal }),
      }),
      el(
        'button',
        {
          className: 'button button--primary',
          attrs: { type: 'button' },
          on: { click: closeReview },
        },
        [t('flashcards.backToDecks')],
      ),
    ]),
  );
  void load();
}

function renderCard() {
  panelEl.hidden = false;
  if (!queue.length) {
    renderDone();
    return;
  }
  const card = queue[0];
  const position = sessionTotal - queue.length + 1;
  // Long cards get a wider window and a smaller font instead of a scrollbar.
  const longest = Math.max(String(card.front).length, String(card.back).length);
  const size = longest > 420 ? ' flash-review--xlong' : longest > 180 ? ' flash-review--long' : '';

  const flip = el(
    'button',
    {
      className: `flashcard${showingBack ? ' is-flipped' : ''}`,
      attrs: {
        type: 'button',
        'aria-pressed': String(showingBack),
        'aria-label': showingBack ? t('flashcards.showFront') : t('flashcards.showBack'),
      },
      on: {
        click: () => {
          showingBack = !showingBack;
          flip.classList.toggle('is-flipped', showingBack);
          flip.setAttribute('aria-pressed', String(showingBack));
          flip.setAttribute(
            'aria-label',
            showingBack ? t('flashcards.showFront') : t('flashcards.showBack'),
          );
          front.setAttribute('aria-hidden', String(showingBack));
          back.setAttribute('aria-hidden', String(!showingBack));
          actions.classList.toggle('is-ready', showingBack);
        },
      },
    },
    [],
  );
  const front = el('span', { className: 'flashcard__face flashcard__face--front' }, [
    el('span', { className: 'flashcard__label', text: t('flashcards.question') }),
    el('span', { className: 'flashcard__text' }, [renderMathText(card.front)]),
    el('span', { className: 'flashcard__hint' }, [
      icon('refresh', 'icon--sm'),
      el('span', { text: t('flashcards.tapToFlip') }),
    ]),
  ]);
  const back = el('span', { className: 'flashcard__face flashcard__face--back' }, [
    logoBird('flashcard__bird'),
    el('span', { className: 'flashcard__label', text: t('flashcards.answer') }),
    el('span', { className: 'flashcard__text' }, [renderMathText(card.back)]),
  ]);
  front.setAttribute('aria-hidden', String(showingBack));
  back.setAttribute('aria-hidden', String(!showingBack));
  flip.append(el('span', { className: 'flashcard__inner' }, [front, back]));

  const actions = el('div', { className: `flash-actions${showingBack ? ' is-ready' : ''}` }, [
    el(
      'button',
      {
        className: 'button button--secondary flash-actions__learning',
        attrs: { type: 'button' },
        on: { click: () => void answer(false) },
      },
      [icon('refresh', 'icon--sm'), el('span', { text: t('flashcards.learning') })],
    ),
    el(
      'button',
      {
        className: 'button button--primary flash-actions__known',
        attrs: { type: 'button' },
        on: { click: () => void answer(true) },
      },
      [icon('check', 'icon--sm'), el('span', { text: t('flashcards.known') })],
    ),
  ]);

  panelEl.replaceChildren(
    el(
      'section',
      { className: `flash-review${size}`, attrs: { 'aria-label': t('flashcards.title') } },
      [
        el('div', { className: 'flash-review__top' }, [
          el('span', {
            className: 'flash-review__count',
            text: t('flashcards.cardOf', { current: position, total: sessionTotal }),
          }),
          el('span', {
            className: 'flash-review__box',
            text:
              card.status === 'known'
                ? t('flashcards.statusKnown')
                : t('flashcards.statusUnlearned'),
          }),
          el(
            'button',
            {
              className: 'icon-button flash-review__close',
              attrs: { type: 'button', 'aria-label': t('flashcards.endSession') },
              on: { click: closeReview },
            },
            [icon('close')],
          ),
        ]),
        progressBar(position - 1, sessionTotal),
        flip,
        actions,
      ],
    ),
  );
}

async function startReview(deckId, onlyUnlearned) {
  showError('');
  queue = await reviewSession(deckId, onlyUnlearned);
  sessionTotal = queue.length;
  knownCount = 0;
  showingBack = false;
  renderCard();
  panelEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function answer(known) {
  const card = queue[0];
  if (!card || busy) return;
  busy = true;
  try {
    await reviewCard(card.id, known);
    if (known) knownCount += 1;
    queue = queue.slice(1);
    showingBack = false;
    renderCard();
  } catch (error) {
    showError(errorMessage(error));
  } finally {
    busy = false;
  }
}

generateButton.addEventListener('click', () => void generator.open());

// Decks and the open review are drawn from code, so they are redrawn in the new language.
document.addEventListener('app:languagechange', () => {
  void load().catch((error) => showError(errorMessage(error)));
  if (!panelEl.hidden && sessionTotal) renderCard();
});

const user = await requireAuth();
mountAppShell({ activeNav: 'flashcards', titleKey: 'flashcards.documentTitle', user });
try {
  await load();
  const deepLinkId = new URLSearchParams(window.location.search).get('id');
  if (deepLinkId) {
    await startReview(deepLinkId, false);
  }
  openFromLink(generator);
} catch (error) {
  showError(errorMessage(error));
}
