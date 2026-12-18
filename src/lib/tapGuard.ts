// A save swaps the button under the finger for a new one (Add becomes Review order). A second tap that was
// meant for the first button must not press the new one, so new actions ignore taps for a short moment.
import { useCallback, useRef } from "react";

export const GUARD_MS = 600;

export function useTapGuard() {
  const armedAt = useRef(0);
  const arm = useCallback(() => { armedAt.current = Date.now(); }, []);
  const onClickCapture = useCallback((e: { stopPropagation: () => void; preventDefault: () => void }) => {
    if (Date.now() - armedAt.current < GUARD_MS) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, []);
  return { arm, guard: { onClickCapture } };
}
