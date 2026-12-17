/**
 * Did this one input event put a whole ID in the box (a password manager or the keyboard's saved-login suggestion)? The sign-in
 * doors then go on to the password step by themselves. Typing adds one character per event, so it never matches, however far it
 * gets; pasting and dropping never match either (Continue is for those).
 * Chrome's autofill sends an input event with no `inputType`; Safari's can be `insertReplacementText` or a single `insertText`.
 */
export function isAutofilledId(prev: string, next: string, inputType: string | undefined, complete: RegExp): boolean {
  if (next === prev || !complete.test(next)) return false;
  if (!inputType || inputType === 'insertReplacementText') return prev === '' || Math.abs(next.length - prev.length) > 1 || complete.test(prev);
  return inputType === 'insertText' && prev === '';
}
