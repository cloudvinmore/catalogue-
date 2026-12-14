'use client';

import { ChevronDown } from 'lucide-react';

/** Scrolls to a section without adding a history entry, so Back still leaves the document in one step. */
function jump(e: React.MouseEvent<HTMLAnchorElement>, id: string) {
  const heading = document.getElementById(id);
  if (!heading) return;
  e.preventDefault();
  e.currentTarget.closest('details')?.removeAttribute('open');
  heading.scrollIntoView();
  heading.focus({ preventScroll: true });
}

function List({ items }: { items: { id: string; title: string }[] }) {
  return (
    <ol className="flex flex-col">
      {items.map((item, i) => (
        <li key={item.id}>
          <a href={`#${item.id}`} onClick={(e) => jump(e, item.id)} className="grid min-h-11 grid-cols-[1.75rem_minmax(0,1fr)] content-center rounded-field px-2 py-2 text-[13px] leading-snug text-ink-2 hover:bg-tint hover:text-ink">
            <span className="text-muted tabular-nums">{i + 1}.</span>
            <span>{item.title}</span>
          </a>
        </li>
      ))}
    </ol>
  );
}

/** `rail` is the desktop contents column; `menu` is the collapsed "Jump to section" of a phone. */
export function LegalContents({ items, variant }: { items: { id: string; title: string }[]; variant: 'rail' | 'menu' }) {
  if (variant === 'rail') {
    return (
      <nav aria-label="Contents" className="sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto">
        <p className="micro mb-2 px-2 text-muted">Contents</p>
        <List items={items} />
      </nav>
    );
  }
  return (
    <details className="group mt-5 rounded-field border border-line-strong print:hidden">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-3.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        Jump to section
        <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="border-t border-line p-1.5">
        <List items={items} />
      </div>
    </details>
  );
}
