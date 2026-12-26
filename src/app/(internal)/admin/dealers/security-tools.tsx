'use client';

import { useState } from 'react';
import { ScanSearch, SearchCheck } from 'lucide-react';
import { ActionMenu } from '@/components/ui/action-menu';
import { ScreenshotInspector } from './screenshot-inspector';
import { TraceRefCode } from './trace-ref';

/**
 * The two anti-leak utilities under the header's ⋯, so they never compete with Invite dealer. Each item opens the same sheet as
 * before (`TraceRefCode`, `ScreenshotInspector`), which stay mounted here and are driven by `open`.
 */
export function SecurityTools({ owner }: { owner: boolean }) {
  const [tool, setTool] = useState<'trace' | 'inspect' | null>(null);
  return (
    <>
      <ActionMenu
        label="Security tools"
        items={[
          { key: 'trace', label: 'Trace reference code', icon: <SearchCheck aria-hidden />, onSelect: () => setTool('trace') },
          { key: 'inspect', label: 'Inspect screenshot', icon: <ScanSearch aria-hidden />, onSelect: () => setTool('inspect') },
        ]}
      />
      <TraceRefCode owner={owner} open={tool === 'trace'} onClose={() => setTool(null)} />
      <ScreenshotInspector open={tool === 'inspect'} onClose={() => setTool(null)} />
    </>
  );
}
