// Safe DOM construction helpers. Text is always set with textContent, never innerHTML,
// so user-controlled or AI-generated content can never be interpreted as HTML.

import { birdScene } from '../components/bird.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICON_SPRITE = '/assets/icons.svg';

/**
 * Create an element.
 * @param {string} tag - Element name, e.g. 'div'.
 * @param {object} [options]
 * @param {string} [options.className]
 * @param {string} [options.text] - Text content (inserted as plain text).
 * @param {Record<string, string>} [options.attrs] - Attributes, e.g. { href: '/', 'aria-label': 'Home' }.
 * @param {Record<string, EventListener>} [options.on] - Event listeners, e.g. { click: handler }.
 * @param {Record<string, string>} [options.style] - CSS properties, e.g. { width: '40%' }. Set
 *   through the CSSOM because the Content-Security-Policy (style-src 'self') blocks inline
 *   style attributes: never pass style in attrs.
 * @param {Array<Node|string|null|undefined|false>} [children] - Child nodes; strings become text.
 * @returns {HTMLElement}
 */
export function el(tag, { className, text, attrs = {}, on = {}, style = {} } = {}, children = []) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  for (const [type, listener] of Object.entries(on)) element.addEventListener(type, listener);
  for (const [property, value] of Object.entries(style)) element.style.setProperty(property, value);
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    element.append(child);
  }
  return element;
}

/**
 * Create a decorative icon from the SVG sprite. Icons are hidden from screen readers:
 * the surrounding button or link must have its own text or aria-label.
 * @param {string} name - Symbol id in assets/icons.svg, e.g. 'dashboard' or 'dashboard-fill'.
 * @param {string} [extraClass]
 * @returns {SVGSVGElement}
 */
export function icon(name, extraClass = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `icon ${extraClass}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `${ICON_SPRITE}#${name}`);
  svg.append(use);
  return svg;
}

/**
 * Show or clear the loading state of a button. The button keeps its label for screen readers;
 * a spinner is drawn by CSS and aria-busy announces the pending request.
 * @param {HTMLButtonElement} button
 * @param {boolean} busy
 */
export function setBusy(button, busy) {
  button.disabled = busy;
  button.classList.toggle('is-loading', busy);
  if (busy) button.setAttribute('aria-busy', 'true');
  else button.removeAttribute('aria-busy');
}

/**
 * The standard empty state: the hummingbird, a short title and hint, and an optional action.
 * @param {object} options
 * @param {string} options.title
 * @param {string} options.text
 * @param {HTMLElement|null} [options.action]
 * @returns {HTMLElement}
 */
export function emptyState({ title, text, action = null }) {
  return el('div', { className: 'empty-state' }, [
    birdScene('empty'),
    el('div', { className: 'empty-state__copy' }, [
      el('h2', { text: title }),
      el('p', { className: 'text-body-sm text-muted', text }),
    ]),
    action,
  ]);
}
