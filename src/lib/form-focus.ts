/**
 * After a failed submit: bring the first invalid control into view and put the cursor in it. Runs on the next frame so the
 * error state React just set (aria-invalid) is in the DOM.
 */
export function focusFirstInvalid(root: HTMLElement | null | undefined) {
  requestAnimationFrame(() => {
    const el = root?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.focus({ preventScroll: true });
  });
}

/** Zod issues -> one message per top-level field (the first one wins), for messages under each field. */
export function issuesByField(issues: readonly { path: readonly PropertyKey[]; message: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const k = String(i.path[0] ?? '_form');
    if (!out[k]) out[k] = i.message;
  }
  return out;
}
