// "Floating" view: after a few quiet seconds, every control and label fades away so only
// the hologram is left (black is see-through on the glasses, so it seems to hang in the air).
// The next press, pinch or touch only brings the controls back; it never triggers a button.

import {useEffect, useRef, useState} from 'react';

/** How long the controls stay after the last press. */
const HIDE_AFTER_MS = 5000;
const WAKE_EVENTS = ['keydown', 'pointerdown', 'wheel'] as const;

export function useFloating(active: boolean, onWake: () => void): boolean {
  const [floating, setFloating] = useState(false);
  const floatingRef = useRef(false);
  const wake = useRef(onWake);
  wake.current = onWake;

  useEffect(() => {
    if (!active) {
      floatingRef.current = false;
      setFloating(false);
      return;
    }
    let timer = 0;
    const hideLater = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        floatingRef.current = true;
        setFloating(true);
        // Nothing invisible should keep the focus.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      }, HIDE_AFTER_MS);
    };
    const onActivity = (event: Event) => {
      if (floatingRef.current) {
        // This press only wakes the controls up.
        event.preventDefault();
        event.stopImmediatePropagation();
        floatingRef.current = false;
        setFloating(false);
        wake.current();
      }
      hideLater();
    };
    WAKE_EVENTS.forEach((name) => window.addEventListener(name, onActivity, {capture: true}));
    hideLater();
    return () => {
      window.clearTimeout(timer);
      WAKE_EVENTS.forEach((name) => window.removeEventListener(name, onActivity, {capture: true}));
    };
  }, [active]);

  return floating;
}
