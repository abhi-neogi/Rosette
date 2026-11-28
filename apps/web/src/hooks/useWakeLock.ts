// Keeps the screen on while `on`: practising from the page beside the timer, nobody touches the screen, and a
// screen that turns off stops the timer and cuts off the microphone. In a browser it's the screen wake lock, which
// the browser lets go of whenever the page is hidden, so it is asked for again when the page comes back. The phone
// apps' WebViews have no wake lock: there the app keeps the screen on itself (the KeepAwake plugin in android/ and
// ios/). Where neither is possible, nothing happens and the screen turns off as usual.

import { registerPlugin } from '@capacitor/core';
import { useEffect } from 'react';

import { isApp } from '../api/client';

const KeepAwake = registerPlugin<{ set(o: { on: boolean }): Promise<void> }>('KeepAwake');

export function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on) return;
    if (isApp) {
      KeepAwake.set({ on: true }).catch(() => {
        /* an older build of the app, without the plugin */
      });
      return () => void KeepAwake.set({ on: false }).catch(() => {});
    }
    if (!('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const ask = () => {
      if (done || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      navigator.wakeLock.request('screen').then(
        (l) => {
          if (done) void l.release();
          else lock = l;
        },
        () => {
          /* refused (battery saver, not allowed here): the screen may turn off as usual */
        },
      );
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      done = true;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release();
    };
  }, [on]);
}
