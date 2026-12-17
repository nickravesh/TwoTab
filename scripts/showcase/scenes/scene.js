// Shared helpers for the showcase scenes. render.mjs injects window.SHOWCASE
// ({ mode, raw, favicons, logo, meta, tabs }) before the page loads; each
// scene defines window.render(t) and resolves window.ready.

export const S = window.SHOWCASE;
document.documentElement.dataset.mode = S.mode;

/** TwoTab's own easing curve, cubic-bezier(0.4, 0, 0.2, 1). */
export const ease = bezier(0.4, 0, 0.2, 1);

/** Progress of t through [a, b], clamped to 0..1. */
export const seg = (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));
export const lerp = (a, b, p) => a + (b - a) * p;

export function bezier(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (u) => ((ax * u + bx) * u + cx) * u;
  const sy = (u) => ((ay * u + by) * u + cy) * u;
  const dx = (u) => (3 * ax * u + 2 * bx) * u + cx;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let u = x;
    for (let i = 0; i < 8; i++) {
      const err = sx(u) - x;
      if (Math.abs(err) < 1e-6) break;
      const d = dx(u);
      if (Math.abs(d) < 1e-6) break;
      u -= err / d;
    }
    return sy(u);
  };
}

export const favicon = (url) => `${S.favicons}${new URL(url).hostname}.png`;

export function el(tag, attrs = {}, parent) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'style') Object.assign(node.style, v);
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else node.setAttribute(k, v);
  }
  if (parent) parent.appendChild(node);
  return node;
}

/** Resolves once every <img> in the document has decoded. */
export const imagesReady = () =>
  Promise.all([...document.images].map((img) => img.decode().catch(() => {
    throw new Error(`Image failed: ${img.src}`);
  })));

/** The macOS arrow pointer. */
export const CURSOR_SVG = `<svg width="17" height="24" viewBox="0 0 17 24" xmlns="http://www.w3.org/2000/svg"><path d="M1.5 1.5v18.2l4.6-4.3 2.9 6.9 3.2-1.4-2.9-6.7h6.3z" fill="#000" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
