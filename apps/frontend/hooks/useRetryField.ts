import { useEffect, useRef } from "react";

/**
 * The field to correct after a refusal: it is selected, ready to be typed
 * again. Fields lose the focus while a request disables them.
 */
export function useRetryField(refused: boolean, busy: boolean) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (refused && !busy) field.current?.select();
  }, [refused, busy]);
  return field;
}
