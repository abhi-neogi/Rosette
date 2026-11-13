import { useCallback, useEffect, useRef, useState } from 'react';

/** The width of an element, kept up to date as the window (or phone orientation) changes. Returns a ref callback,
 * so it also follows an element that appears later or moves (e.g. into a portal). */
export function useWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [width, setWidth] = useState(0);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    ro.current?.disconnect();
    ro.current = null;
    if (!el) return;
    setWidth(el.clientWidth);
    ro.current = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.current.observe(el);
  }, []);
  useEffect(() => () => ro.current?.disconnect(), []);
  return [ref, width];
}
