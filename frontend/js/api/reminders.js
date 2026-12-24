import { apiRequest } from './client.js';

/** @returns {Promise<{enabled: boolean|null}>} null: this student was not asked yet. */
export function getReminderSetting() {
  return apiRequest('/reminders');
}

export function saveReminderSetting(enabled) {
  return apiRequest('/reminders', { method: 'PUT', body: { enabled } });
}

/** Turn reminders off with the token from an email, without signing in. */
export function stopReminders(token) {
  return apiRequest('/reminders/stop', { method: 'POST', body: { token } });
}
