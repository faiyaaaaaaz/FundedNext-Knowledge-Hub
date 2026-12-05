import { useEffect, useRef, useState } from 'react';

// A floating "back to top" button for every page. Pages here scroll either the window or a large inner
// panel, so it follows whichever big scroller the reader last moved and scrolls that one.
const SHOW_AFTER = 480;

function mainScroller(target) {
  if (!target || target === document || target === document.documentElement || target === document.body) return window;
  if (!(target instanceof Element)) return null;
  // Ignore small panels such as dropdowns, side drawers and the transcript pane.
  if (target.clientWidth < window.innerWidth * 0.6 || target.clientHeight < window.innerHeight * 0.5) return null;
  return target;
}
const offsetOf = (scroller) => (scroller === window ? window.scrollY || document.documentElement.scrollTop : scroller.scrollTop);

export default function BackToTop() {
  const [visible, setVisible] = useState(false);
  const scroller = useRef(null);

  useEffect(() => {
    function onScroll(event) {
      const found = mainScroller(event.target);
      if (!found) return;
      scroller.current = found;
      setVisible(offsetOf(found) > SHOW_AFTER);
    }
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, []);

  function toTop() {
    const target = scroller.current || window;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  }

  return (
    <button type="button" className={`btt ${visible ? 'show' : ''}`} onClick={toTop} aria-label="Back to top" title="Back to top" tabIndex={visible ? 0 : -1} aria-hidden={!visible}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5" /><path d="M5 12l7-7 7 7" /></svg>
    </button>
  );
}
