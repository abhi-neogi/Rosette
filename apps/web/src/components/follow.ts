// Keeping the playing line in view without moving the rest of the page.
//
// element.scrollIntoView scrolls every scrolling ancestor, the window included. When the music sits in its own
// scrolling column (the practice room's music beside the metronome) that drags the other column along too, just
// as the player is watching the beat. So: scroll only the nearest box that scrolls, and the window only when the
// music isn't in one (as on a phone, where the page is a single column).

function scrollParent(el: Element): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return null;
}

/** Bring `el` to the middle of its scrolling box if it is near or past an edge of it. `top`/`bottom`: the room
 * (px) to keep at the window's edges when the window is what scrolls (the sticky top bar, the play bar). */
export function follow(el: Element, top = 70, bottom = 90): void {
  const behavior: ScrollBehavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const r = el.getBoundingClientRect();
  const box = scrollParent(el);
  if (!box) {
    if (r.top < top || r.bottom > innerHeight - bottom) el.scrollIntoView({ block: 'center', behavior });
    return;
  }
  const b = box.getBoundingClientRect();
  // the part of the box that is on screen (a tall box may run past the window)
  const viewTop = Math.max(b.top, top),
    viewBottom = Math.min(b.bottom, innerHeight - bottom);
  if (r.top >= viewTop && r.bottom <= viewBottom) return;
  const target = box.scrollTop + (r.top + r.bottom) / 2 - (viewTop + viewBottom) / 2;
  box.scrollTo({ top: Math.max(0, target), behavior });
}
