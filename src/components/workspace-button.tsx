'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { LayoutGrid } from 'lucide-react';
import Link from '@/components/app-link';
import { CountBadge } from '@/components/count-badge';
import { FloatingDialog } from '@/components/floating-dialog';
import { NavIcon } from '@/components/nav-links';
import { useWorkspaceCounts } from '@/components/pending-count';
import { SettingsGroup, SettingsRow } from '@/components/ui/settings-list';
import type { WorkspaceGroupData } from '@/lib/nav';

/**
 * The top bar's "More" button between the Bell and the profile portrait.
 * Renders nothing when the signed-in user has nowhere else to go (and the TopBar itself is never rendered in Present
 * mode or the Showroom slideshow). Up to four places are rows with one line each; more are icon and name tiles, 3 across on phones, 4 from sm.
 */
export function WorkspaceButton({ groups }: { groups: WorkspaceGroupData[] }) {
  const pathname = usePathname();
  const counts = useWorkspaceCounts();
  const [open, setOpen] = useState(false);

  useEffect(() => setOpen(false), [pathname]);

  if (!groups.length) return null;
  // Two or three places read better as rows that say what they are than as a half-empty grid.
  const all = groups.flatMap((g) => g.items);
  const rows = all.length <= 4;

  return (
    <>
      <button
        type="button"
        aria-label="More"
        title="More"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="press-sm relative grid size-11 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-tint/70 hover:text-ink"
      >
        <LayoutGrid className="size-5" aria-hidden />
      </button>

      <FloatingDialog open={open} onClose={() => setOpen(false)} title="More" size={rows ? 'md' : 'lg'} focusSelector={null}>
        {rows ? (
          <SettingsGroup>
            {all.map((item) => (
              <SettingsRow key={item.href} href={item.href} prefetch={false} icon={<NavIcon icon={item.icon} />} label={item.label} value={item.note ?? ''} badge={<CountBadge n={counts[item.href] ?? 0} />} />
            ))}
          </SettingsGroup>
        ) : (
          <div className="flex flex-col gap-5">
            {groups.map((group, idx) => {
              const headingId = group.title ? `workspace-group-${idx}` : undefined;
              return (
                <section key={group.title ?? `group-${idx}`} aria-labelledby={headingId}>
                  {group.title ? (
                    <h3 id={headingId} className="mb-2 px-1 text-[13px] font-medium tracking-normal text-muted">
                      {group.title}
                    </h3>
                  ) : null}
                  <ul className="grid grid-cols-3 gap-x-1 gap-y-2 sm:grid-cols-4 sm:gap-x-2">
                    {group.items.map((item) => {
                      const count = counts[item.href] ?? 0;
                      return (
                        <li key={item.href} className="min-w-0">
                          <Link
                            href={item.href}
                            prefetch={false}
                            onClick={() => setOpen(false)}
                            className="press-sm flex min-h-[84px] flex-col items-center justify-start gap-2 rounded-card px-1.5 py-3 text-center text-[13px] leading-tight font-medium text-ink transition-colors hover:bg-tint/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                          >
                            <span className="relative flex size-6 shrink-0 items-center justify-center text-ink-2">
                              <NavIcon icon={item.icon} className="size-6" />
                              {count > 0 ? (
                                <span className="absolute -top-1.5 -right-2.5 flex">
                                  <CountBadge n={count} className="ring-2 ring-surface" />
                                  <span className="sr-only"> waiting</span>
                                </span>
                              ) : null}
                            </span>
                            <span className="max-w-full break-words text-balance">{item.label}</span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </FloatingDialog>
    </>
  );
}
