// Georgian national exams: the last two years' tests, taken and graded in GiLu.

import { apiRequest } from './client.js';

export function listPastExams() {
  return apiRequest('/national-exams');
}

/** Start the official test ("official") or a similar one the AI writes ("generated"), which can
 * be about one topic only. */
export function startNationalExam(examId, kind, { topic } = {}) {
  return apiRequest(`/national-exams/${encodeURIComponent(examId)}/attempts`, {
    method: 'POST',
    body: topic ? { kind, topic } : { kind },
    timeoutMs: 180_000,
  });
}

export function getNationalAttempt(attemptId) {
  return apiRequest(`/national-exams/attempts/${encodeURIComponent(attemptId)}`);
}

export function listNationalAttempts(limit = 20) {
  return apiRequest(`/national-exams/attempts?limit=${limit}`);
}

export function getNationalProgress() {
  return apiRequest('/national-exams/progress');
}

/** Hand in the answers ({task number: answer}); the AI grades the written ones. */
export function submitNationalAttempt(attemptId, answers, language) {
  return apiRequest(`/national-exams/attempts/${encodeURIComponent(attemptId)}/submit`, {
    method: 'POST',
    body: { answers, language },
    timeoutMs: 180_000,
  });
}

/** Add a photo of handwritten work to a written task. */
export function addNationalPhoto(attemptId, number, file) {
  const form = new FormData();
  form.append('number', number);
  form.append('file', file, file.name || 'answer.jpg');
  return apiRequest(`/national-exams/attempts/${encodeURIComponent(attemptId)}/photos`, {
    method: 'POST',
    body: form,
    timeoutMs: 120_000,
  });
}

export function deleteNationalPhoto(attemptId, photoId) {
  return apiRequest(
    `/national-exams/attempts/${encodeURIComponent(attemptId)}/photos/${encodeURIComponent(photoId)}`,
    { method: 'DELETE' },
  );
}

export function deleteNationalAttempt(attemptId) {
  return apiRequest(`/national-exams/attempts/${encodeURIComponent(attemptId)}`, {
    method: 'DELETE',
  });
}
