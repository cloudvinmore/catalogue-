'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ScanSearch, SearchCheck, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { ScreenshotInspector } from './screenshot-inspector';
import { TraceRefCode } from './trace-ref';

/**
 * The two anti-leak utilities behind one quiet "Security tools" button, so they never compete with Invite dealer. Each item opens the
 * same sheet as before (`TraceRefCode`, `ScreenshotInspector`), which stay mounted here and are driven by `open`.
 */
export function SecurityTools({ owner, className }: { owner: boolean; className?: string }) {
  const [menu, setMenu] = useState(false);
  const [tool, setTool] = useState<'trace' | 'inspect' | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [menu]);

  const pick = (next: 'trace' | 'inspect') => {
    setMenu(false);
    setTool(next);
  };
  const item = 'press-sm flex min-h-11 w-full items-center gap-3 rounded-field px-3 text-left text-sm font-semibold text-ink transition-colors hover:bg-tint focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-ink-2';

  return (
    <div ref={ref} className={cn('relative', className)}>
      <Button variant="outline" aria-haspopup="menu" aria-expanded={menu} aria-controls={menu ? menuId : undefined} onClick={() => setMenu((v) => !v)} aria-label="Security tools" className="max-sm:px-3.5">
        <ShieldCheck aria-hidden /> <span className="max-sm:hidden">Security tools</span>
        <ChevronDown className={cn('transition-transform duration-200', menu && 'rotate-180')} aria-hidden />
      </Button>
      {menu ? (
        <div id={menuId} role="menu" aria-label="Security tools" className="fade-in absolute right-0 z-30 mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-card border border-line bg-surface p-1.5 shadow-float">
          <button type="button" role="menuitem" className={item} onClick={() => pick('trace')}>
            <SearchCheck aria-hidden /> Trace reference code
          </button>
          <button type="button" role="menuitem" className={item} onClick={() => pick('inspect')}>
            <ScanSearch aria-hidden /> Inspect screenshot
          </button>
        </div>
      ) : null}
      <TraceRefCode owner={owner} open={tool === 'trace'} onClose={() => setTool(null)} />
      <ScreenshotInspector open={tool === 'inspect'} onClose={() => setTool(null)} />
    </div>
  );
}
