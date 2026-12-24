// Weekly report to a parent: the student's settings, and the links in the parent's emails.

import { apiRequest } from './client.js';

/** { status: 'none' | 'pending' | 'active' | 'stopped', email, language, invited_at, last_report_at } */
export function getParent() {
  return apiRequest('/parent-report');
}

/** Invites the parent; a new address gets a new invitation, a new language only saves it. */
export function saveParent(email, language) {
  return apiRequest('/parent-report', { method: 'PUT', body: { email, language } });
}

export function resendInvitation() {
  return apiRequest('/parent-report/resend', { method: 'POST' });
}

export function removeParent() {
  return apiRequest('/parent-report', { method: 'DELETE' });
}

/** The report as it is right now, in the parent's language. */
export function getReportPreview(language) {
  return apiRequest(`/parent-report/preview?language=${encodeURIComponent(language)}`);
}

// For the parent, without an account. The token comes from the email.

/** { student_name, status, language }. Changes nothing. */
export function getParentLink(token) {
  return apiRequest(`/public/parent-report?token=${encodeURIComponent(token)}`);
}

export function confirmReports(token) {
  return apiRequest('/public/parent-report/confirm', { method: 'POST', body: { token } });
}

export function stopReports(token) {
  return apiRequest('/public/parent-report/stop', { method: 'POST', body: { token } });
}
