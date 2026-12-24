// Progress: exam results, streak, activity, quiz scores and weak topics (FR-PROG-1, FR-PROG-2).

import { requireAuth } from '../api/auth.js';
import { getProgressSummary, getWeakTopics } from '../api/progress.js';
import { mountAppShell } from '../components/app-shell.js';
import { mountNationalProgress } from '../components/national-dashboard.js';
import { t } from '../i18n/index.js';
import { el, icon } from '../utils/dom.js';
import { errorMessage } from '../utils/errors.js';

const user = await requireAuth();
mountAppShell({ activeNav: 'progress', titleKey: 'progress.documentTitle', user });
mountNationalProgress(document.getElementById('national-progress'));

const progressError = document.getElementById('progress-error');
const activityChart = document.getElementById('activity-chart');
const scoresList = document.getElementById('scores-list');
const weakList = document.getElementById('weak-list');

function showError(error) {
  progressError.replaceChildren(
    icon('error'),
    el('div', { className: 'alert__body' }, [
      el('p', { className: 'text-label-md', text: t('progress.loadFailed') }),
      el('p', { text: errorMessage(error) }),
    ]),
  );
  progressError.hidden = false;
}

function emptyBlock(messageKey) {
  return el('p', { className: 'text-muted', text: t(messageKey) });
}

function renderStreak(days) {
  document.getElementById('stat-streak').textContent = String(days);
  document.getElementById('stat-streak-unit').textContent = t(
    days === 1 ? 'progress.streakDay' : 'progress.streakDays',
  );
}

function renderStats(summary) {
  renderStreak(summary.streak_days);
  document.getElementById('flash-total').textContent = String(summary.flashcards.total);
  document.getElementById('flash-learning').textContent = String(summary.flashcards.learning);
  document.getElementById('flash-known').textContent = String(summary.flashcards.known);
}

function renderActivity(days) {
  const max = Math.max(1, ...days.map((day) => day.count));
  activityChart.replaceChildren(
    ...days.map((day) => {
      const height = Math.round((day.count / max) * 100);
      return el('div', { className: 'activity-chart__day' }, [
        el('div', {
          className: 'activity-chart__bar',
          style: { height: `${Math.max(day.count > 0 ? 12 : 4, height)}%` },
          attrs: {
            title: `${day.date}: ${day.count}`,
            'aria-label': t('progress.activityBar', { date: day.date, count: day.count }),
          },
        }),
        el('span', {
          className: 'activity-chart__label tabular-nums',
          text: day.date.slice(5),
        }),
      ]);
    }),
  );
}

function renderScores(scores) {
  if (!scores.length) {
    scoresList.replaceChildren(emptyBlock('progress.scoresEmpty'));
    return;
  }
  scoresList.replaceChildren(
    ...scores.map((row) => {
      const scoreText =
        row.score === null || row.max_score === null ? '—' : `${row.score}/${row.max_score}`;
      return el('div', { className: 'list-row' }, [
        el('div', { className: 'list-row__main' }, [
          el('p', { className: 'text-label-md', text: row.quiz_title }),
          el('p', { className: 'text-body-sm text-muted', text: row.subject_name }),
        ]),
        el('span', { className: 'status-pill status-pill--info tabular-nums', text: scoreText }),
      ]);
    }),
  );
}

function renderWeakTopics(items) {
  if (!items.length) {
    weakList.replaceChildren(emptyBlock('progress.weakEmpty'));
    return;
  }
  weakList.replaceChildren(
    ...items.map((item) =>
      el('div', { className: 'list-row' }, [
        el('p', { className: 'text-label-md', text: item.topic }),
        el('span', {
          className: 'status-pill status-pill--muted tabular-nums',
          text: t('progress.wrongCount', { count: item.wrong_count }),
        }),
      ]),
    ),
  );
}

async function loadDashboard() {
  try {
    const [summary, weak] = await Promise.all([getProgressSummary(), getWeakTopics()]);
    progressError.hidden = true;
    progressError.replaceChildren();
    renderStats(summary);
    renderActivity(summary.activity_last_7_days);
    renderScores(summary.quiz_scores);
    renderWeakTopics(weak.items);
  } catch (error) {
    showError(error);
  }
}

document.addEventListener('app:languagechange', loadDashboard);
loadDashboard();
