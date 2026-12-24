// Authentication API helpers and route guards (session cookie + CSRF via apiRequest).

import { apiRequest, ApiError } from './client.js';

export async function getMe() {
  return apiRequest('/auth/me');
}

export async function login(email, password) {
  return apiRequest('/auth/login', { method: 'POST', body: { email, password } });
}

export async function register({
  email,
  password,
  display_name,
  username,
  ui_language,
  accept_terms,
}) {
  return apiRequest('/auth/register', {
    method: 'POST',
    body: { email, password, display_name, username, ui_language, accept_terms },
  });
}

/** Whether a username is free; reason is username_taken, username_format or username_reserved. */
export function checkUsername(username) {
  return apiRequest(`/auth/username-available?username=${encodeURIComponent(username)}`);
}

export async function logout() {
  return apiRequest('/auth/logout', { method: 'POST' });
}

export async function verifyEmail(token) {
  return apiRequest('/auth/verify-email', { method: 'POST', body: { token } });
}

export async function requestPasswordReset(email) {
  return apiRequest('/auth/password-reset/request', { method: 'POST', body: { email } });
}

export async function confirmPasswordReset(token, new_password) {
  return apiRequest('/auth/password-reset/confirm', {
    method: 'POST',
    body: { token, new_password },
  });
}

/**
 * Ensure the visitor is signed in; otherwise redirect to login with a return URL.
 * @returns {Promise<object>} The authenticated user object.
 */
export async function requireAuth() {
  try {
    const data = await getMe();
    return data.user;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      // Someone new opening the site sees what GiLu is; a link to a page inside asks to log in.
      if (window.location.pathname === '/') {
        window.location.replace('/welcome.html');
        return new Promise(() => {});
      }
      const next = encodeURIComponent(`${window.location.pathname}${window.location.search}`);
      window.location.assign(`/login.html?next=${next}`);
      return new Promise(() => {});
    }
    throw error;
  }
}

/**
 * On login/register pages: send authenticated users to home or the `next` query param.
 */
export async function redirectIfAuthenticated() {
  try {
    await getMe();
    const params = new URLSearchParams(window.location.search);
    const next = params.get('next');
    const target = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
    window.location.assign(target);
    return new Promise(() => {});
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return;
    throw error;
  }
}
