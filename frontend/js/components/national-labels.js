// Names for Georgian national exam subjects, variants and attempts.

import { t } from '../i18n/index.js';

export function subjectName(key) {
  return t(`national.subject.${key}`);
}

// Foreign languages test the same skills, so they share the topic names.
const LANGUAGES = ['english', 'german', 'french', 'russian', 'ossetian'];

export function topicName(subject, topic) {
  return t(`national.topic.${LANGUAGES.includes(subject) ? 'language' : subject}.${topic}`);
}

export function variantLabel(variant) {
  if (/^\d+$/.test(variant)) return t('national.variant', { number: variant });
  return t(`national.variant.${variant}`);
}

/** "Mathematics 2026 · Test 1", or "Mathematics · Plane geometry" for practice on one topic. */
export function attemptTitle(attempt) {
  if (attempt.focus_topic) {
    const topic = topicName(attempt.subject, attempt.focus_topic);
    return `${subjectName(attempt.subject)} · ${topic}`;
  }
  return t('national.attemptTitle', {
    subject: subjectName(attempt.subject),
    year: attempt.year,
    variant: variantLabel(attempt.variant),
  });
}

export function attemptHref(attempt) {
  return `/national-exam.html?attempt=${encodeURIComponent(attempt.id)}`;
}
