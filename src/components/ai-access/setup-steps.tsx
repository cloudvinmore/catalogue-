'use client';

import { useState } from 'react';
import { CopyButton } from '@/components/copy-button';
import { Disclosure } from '@/components/ui/disclosure';
import { RadioPills } from '@/components/ui/radio-pills';
import { MARKET_OVERVIEW_PROMPT, SUPPLIER_PDF_PROMPT } from '@/lib/mcp/prompts';
import { scopeAllows, type McpScope } from '@/lib/mcp/scopes';
import { advancedSetups, setupGuides, type SetupGuide } from '@/lib/mcp/snippets';
import { cn } from '@/lib/utils';

/**
 * Only ever drawn inside an open dialog, in the browser. The address is the one the person is on, never a stored setting: a key must
 * not be sent to an old address. `scope` decides which ready-made questions are offered.
 */
export function SetupSteps({ token, scope, first = 'claude' }: { token: string | null; scope: McpScope; first?: SetupGuide['id'] }) {
  const guides = setupGuides(window.location.origin, token);
  const [id, setId] = useState<string>(first);
  const guide = guides.find((g) => g.id === id) ?? guides[0];
  return (
    <div className="flex flex-col gap-4">
      <RadioPills name="assistant" legend="Assistant" value={id} options={guides.map((g) => ({ value: g.id, label: g.label }))} onChange={setId} />
      {guide.intro ? <p className="text-sm text-pretty text-ink">{guide.intro}</p> : null}
      <ol className={cn('flex flex-col gap-2 text-sm text-pretty text-ink-2 marker:text-muted', guide.steps.length > 1 && 'list-decimal pl-5')}>
        {guide.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <div className="flex flex-col gap-2.5">
        <p className="rounded-field border border-line bg-tint/50 px-3.5 py-3 font-mono text-[13px] break-all text-ink select-all" translate="no">
          {guide.copy[0].text}
        </p>
        <div className="flex flex-wrap gap-2">
          {guide.copy.map((c) => (
            <CopyButton key={c.label} text={c.text} label={c.label} className="max-sm:flex-1" />
          ))}
        </div>
      </div>
      {guide.note ? <p className="text-[13px] leading-relaxed text-pretty text-muted">{guide.note}</p> : null}

      <section className="flex flex-col gap-2.5 border-t border-line pt-4">
        <h3 className="text-[15px] font-semibold text-ink">Try it</h3>
        <p className="text-sm text-pretty text-ink-2">Start a new chat, attach the supplier PDF if you have one, and paste one of these.</p>
        <div className="flex flex-wrap gap-2">
          <CopyButton text={SUPPLIER_PDF_PROMPT} label="Copy Supplier PDF prompt" className="max-sm:w-full" />
          {scopeAllows(scope, 'briefing') ? <CopyButton text={MARKET_OVERVIEW_PROMPT} label="Copy Market Analysis prompt" className="max-sm:w-full" /> : null}
        </div>
      </section>

      {guide.id === 'gemini' ? (
        <Disclosure label="Advanced / desktop setup">
          <div className="flex min-w-0 flex-col gap-5">
            {token ? null : <p className="text-[13px] text-pretty text-muted">Replace YOUR_ACCESS_KEY with the key you saved.</p>}
            {advancedSetups(window.location.origin, token).map((a) => (
              <div key={a.id} className="flex min-w-0 flex-col gap-2">
                <h4 className="text-sm font-semibold text-ink">{a.label}</h4>
                <p className="text-[13px] text-pretty text-ink-2">{a.steps}</p>
                <pre tabIndex={0} aria-label={a.label} className="max-h-56 overflow-auto rounded-field border border-line bg-tint/50 p-3.5 font-mono text-[12px] leading-relaxed text-ink" translate="no">
                  {a.copy.text}
                </pre>
                <CopyButton text={a.copy.text} label={a.copy.label} className="self-start max-sm:self-stretch" />
              </div>
            ))}
          </div>
        </Disclosure>
      ) : null}
    </div>
  );
}
