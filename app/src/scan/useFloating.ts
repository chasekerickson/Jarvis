// "Floating" view: after a few quiet seconds, every control and label fades away so only
// the hologram is left (black is see-through on the glasses, so it seems to hang in the air).
//
// While it floats, the Neural Band (or a finger on the phone) steers the hologram directly:
//   pinch and drag   -> spin it (sideways) and tilt it (up/down)
//   swipe left/right -> turn it
//   swipe up/down    -> move closer / further away
//   a quick pinch    -> bring the controls back (it never presses a button by accident)

import {HAND_ACTIVITY} from '../hand/handControl';
import {useEffect, useRef, useState} from 'react';

/** How long the controls stay after the last press. */
const HIDE_AFTER_MS = 5000;
/** Movement (in screen pixels) before a pinch counts as a drag rather than a tap. */
const DRAG_MIN_PX = 8;
/** A pinch also sends "Enter"; wait this long to see whether it turns into a drag. */
const TAP_WAIT_MS = 250;
/** Ignore the "Enter" that can follow the end of a drag. */
const AFTER_DRAG_MS = 400;
/** Ignore the second half of the pinch that woke the controls. */
const AFTER_WAKE_MS = 400;

/** Switches on drag gestures (see styles.css); only ever while floating. */
const DRAG_CLASS = 'jarvis-drag';

export type Swipe = 'left' | 'right' | 'up' | 'down';

export interface FloatingHandlers {
  onWake(): void;
  onDrag(dx: number, dy: number): void;
  onSwipe(direction: Swipe): void;
}

const SWIPES: Record<string, Swipe> = {ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down'};

/** Send this on the window to bring the floating controls back. */
export const WAKE_CONTROLS = 'jarvis-wake-controls';

export function useFloating(active: boolean, handlers: FloatingHandlers): boolean {
  const [floating, setFloating] = useState(false);
  const live = useRef(handlers);
  live.current = handlers;

  useEffect(() => {
    if (!active) {
      setFloating(false);
      return;
    }
    let isFloating = false;
    let hideTimer = 0;
    let tapTimer = 0;
    let press: {x: number; y: number; travel: number} | null = null;
    let dragging = false;
    let dragEndedAt = 0;
    let wokeAt = 0;

    const hideLater = () => {
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => {
        isFloating = true;
        setFloating(true);
        document.body.classList.add(DRAG_CLASS);
        // Nothing invisible should keep the focus.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      }, HIDE_AFTER_MS);
    };
    const wake = () => {
      window.clearTimeout(tapTimer);
      if (!isFloating) return;
      isFloating = false;
      wokeAt = performance.now();
      setFloating(false);
      document.body.classList.remove(DRAG_CLASS);
      live.current.onWake();
      hideLater();
    };
    /** While floating, the event is ours alone: no button underneath ever sees it. */
    const swallow = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    const onKey = (event: KeyboardEvent) => {
      // A pinch sends a press and an "Enter" together: the half that arrives just after
      // waking the controls must not also press a button.
      if (!isFloating && (event.key === 'Enter' || event.key === ' ') && performance.now() - wokeAt < AFTER_WAKE_MS) {
        return swallow(event);
      }
      if (!isFloating) return hideLater();
      const swipe = SWIPES[event.key];
      if (swipe) {
        swallow(event);
        live.current.onSwipe(swipe);
      } else if (event.key === 'Enter' || event.key === ' ') {
        swallow(event);
        if (dragging || performance.now() - dragEndedAt < AFTER_DRAG_MS) return;
        window.clearTimeout(tapTimer);
        tapTimer = window.setTimeout(wake, TAP_WAIT_MS);
      }
    };
    const onDown = (event: PointerEvent) => {
      if (!isFloating) return hideLater();
      swallow(event);
      press = {x: event.clientX, y: event.clientY, travel: 0};
      dragging = false;
    };
    const onMove = (event: PointerEvent) => {
      if (!isFloating || !press) return;
      swallow(event);
      const dx = event.clientX - press.x;
      const dy = event.clientY - press.y;
      press = {x: event.clientX, y: event.clientY, travel: press.travel + Math.abs(dx) + Math.abs(dy)};
      if (!dragging && press.travel >= DRAG_MIN_PX) {
        dragging = true;
        window.clearTimeout(tapTimer);
      }
      if (dragging) live.current.onDrag(dx, dy);
    };
    const onUp = (event: PointerEvent) => {
      if (!isFloating || !press) return;
      swallow(event);
      const wasDrag = dragging;
      press = null;
      dragging = false;
      if (wasDrag) dragEndedAt = performance.now();
      else wake();
    };
    const onClick = (event: MouseEvent) => {
      if (isFloating || performance.now() - wokeAt < AFTER_WAKE_MS) swallow(event);
    };

    // Hand control: pointing at the controls keeps them up; a quick pinch on empty space wakes them.
    const onHandActivity = () => {
      if (!isFloating) hideLater();
    };

    const opts = {capture: true};
    window.addEventListener(HAND_ACTIVITY, onHandActivity);
    window.addEventListener(WAKE_CONTROLS, wake);
    window.addEventListener('keydown', onKey, opts);
    window.addEventListener('pointerdown', onDown, opts);
    window.addEventListener('pointermove', onMove, opts);
    window.addEventListener('pointerup', onUp, opts);
    window.addEventListener('pointercancel', onUp, opts);
    window.addEventListener('click', onClick, opts);
    hideLater();
    return () => {
      document.body.classList.remove(DRAG_CLASS);
      window.clearTimeout(hideTimer);
      window.clearTimeout(tapTimer);
      window.removeEventListener('keydown', onKey, opts);
      window.removeEventListener('pointerdown', onDown, opts);
      window.removeEventListener('pointermove', onMove, opts);
      window.removeEventListener('pointerup', onUp, opts);
      window.removeEventListener('pointercancel', onUp, opts);
      window.removeEventListener('click', onClick, opts);
      window.removeEventListener(HAND_ACTIVITY, onHandActivity);
      window.removeEventListener(WAKE_CONTROLS, wake);
    };
  }, [active]);

  return floating;
}
