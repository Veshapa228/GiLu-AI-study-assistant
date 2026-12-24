// The GiLu hummingbird in three small drawings. It appears only where it says something: a page
// with nothing in it yet, a test being marked, and a test with full marks.

const SVG_NS = 'http://www.w3.org/2000/svg';
const LOGO = '/assets/logo-mark.png';

function shape(name, attrs) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

const bird = (x, y, size) => shape('image', { href: LOGO, x, y, width: size, height: size });
const line = (className, d) => shape('path', { class: className, d });

/** A squared sheet, the same paper as the marked answers. */
function sheet(x, y, columns, rows, cell = 12) {
  const width = columns * cell;
  const height = rows * cell;
  let grid = '';
  for (let i = 1; i < columns; i += 1) grid += `M${x + i * cell} ${y}v${height}`;
  for (let i = 1; i < rows; i += 1) grid += `M${x} ${y + i * cell}h${width}`;
  return [
    shape('rect', { class: 'bird__sheet', x, y, width, height, rx: 4 }),
    line('bird__grid', grid),
  ];
}

const SCENES = {
  // Flying in, with its path behind it: nothing has landed on this page yet.
  empty: () => [
    line('bird__path', 'M8 104C34 72 52 118 76 96S92 50 66 56s-4 44 34 34 30-26 44-32'),
    bird(134, 8, 76),
  ],
  // Going down the sheet, one answer after another.
  marking: () => [
    ...sheet(36, 20, 10, 9),
    line('bird__ink', 'M50 45c14-7 22 6 36-1s20 3 28 0'),
    line('bird__ink', 'M50 75c10-6 24 5 32 0s14 2 20-1'),
    line('bird__ink', 'M50 105c16-6 20 5 38 0'),
    line('bird__tick bird__tick--1', 'M126 42l6 7 12-15'),
    line('bird__tick bird__tick--2', 'M126 72l6 7 12-15'),
    line('bird__tick bird__tick--3', 'M126 102l6 7 12-15'),
    bird(142, 4, 70),
  ],
  // Resting on a finished sheet with one big tick.
  full: () => [
    ...sheet(36, 32, 10, 8),
    line('bird__tick bird__tick--big', 'M66 82l20 22 46-54'),
    bird(134, 4, 70),
  ],
};

/**
 * A decorative drawing, hidden from screen readers.
 * @param {'empty'|'marking'|'full'} scene
 * @returns {SVGSVGElement}
 */
export function birdScene(scene) {
  const svg = shape('svg', {
    class: `bird bird--${scene}`,
    viewBox: '0 0 220 136',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.append(...SCENES[scene]());
  return svg;
}
