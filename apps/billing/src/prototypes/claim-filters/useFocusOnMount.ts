import { RefObject, useEffect, useRef } from 'react';

// Focuses the element once it's on screen: `inputRef={useFocusOnMount()}`.
//
// `autoFocus` isn't enough inside a Popover or Dialog under React StrictMode: the modal's focus trap
// is set up twice in development, and its first teardown hands focus back to the element that opened
// it. An effect runs again with the trap, so the input ends up focused either way.
export function useFocusOnMount<T extends HTMLElement = HTMLInputElement>(): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}
