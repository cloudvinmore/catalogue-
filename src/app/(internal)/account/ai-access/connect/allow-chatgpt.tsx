'use client';

import { useState, useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { ScopeChoice } from '@/components/ai-access/scope-choice';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import type { AuthorizeRequest } from '@/lib/mcp/oauth';
import { OWNER_SCOPES, SCOPE_LABEL, SCOPE_NOTE, type McpScope } from '@/lib/mcp/scopes';
import { runSafeAction } from '@/lib/net-action';
import { allowChatGpt } from '../actions';

/** The way back is an ordinary navigation, not a form post: the page's security rules keep forms on this site. */
export function AllowChatGpt({ name, request, granted, cancelUrl }: { name: string; request: AuthorizeRequest; /** A manager's approved access. Null for an owner, who chooses. */ granted: McpScope | null; cancelUrl: string }) {
  const [scope, setScope] = useState<(typeof OWNER_SCOPES)[number]>('catalogue_stock');
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [pending, start] = useTransition();
  const busy = pending || leaving;

  const allow = () => {
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => allowChatGpt(request, granted ?? scope));
      if (!res.ok) return setError(res.error);
      setLeaving(true);
      window.location.assign(res.data.url);
    });
  };

  return (
    <>
      <p className="text-sm text-pretty text-ink-2">
        You are signed in as <span className="font-semibold text-ink">{name}</span>. ChatGPT will be able to read, never change anything, and its questions are recorded under your name.
      </p>
      {granted ? (
        <div className="rounded-field border border-line bg-tint/50 px-3.5 py-3">
          <p className="text-sm font-semibold text-ink">{SCOPE_LABEL[granted]}</p>
          <p className="mt-0.5 text-[13px] text-pretty text-muted">{SCOPE_NOTE[granted]}</p>
        </div>
      ) : (
        <ScopeChoice scopes={OWNER_SCOPES} value={scope} onChange={setScope} />
      )}
      <p className="text-[13px] text-pretty text-muted">Only continue if you started this from ChatGPT yourself. If ChatGPT was connected before, that earlier connection stops.</p>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setLeaving(true);
            window.location.assign(cancelUrl);
          }}
        >
          Cancel
        </Button>
        <Button onClick={allow} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Allow
        </Button>
      </div>
    </>
  );
}
