import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { Alert } from '@/components/ui/card';
import { requireRole } from '@/lib/auth/session';
import { staffCount } from '@/lib/auth/staff-count';
import { getPermanentCardOrigin } from '@/lib/qr/base-url';
import type { CardPrintExportRow, StaffCardRegistryRow } from '@/lib/staff-cards-shared';
import { createClient } from '@/lib/supabase/server';
import { INTERNAL_ROLES } from '@/lib/types';
import { CardsView, type StaffOption } from './cards-view';

export const metadata: Metadata = { title: 'Permanent ID cards' };
export const dynamic = 'force-dynamic';

export default async function PermanentCardsPage() {
  await requireRole(['super_admin']);
  const supabase = await createClient();
  const [cardsRes, exportsRes, staffRes, settingRes, owners] = await Promise.all([
    supabase.rpc('owner_list_staff_cards'),
    supabase.rpc('owner_list_card_print_exports', { p_limit: 80 }),
    supabase
      .rpc('staff_profiles')
      .select('id, employee_code, full_name, organisation, is_active')
      .in('role', INTERNAL_ROLES.filter((r) => r !== 'super_admin'))
      .order('employee_code'),
    supabase.from('app_settings').select('value').eq('key', 'allow_media_print_card_details').maybeSingle(),
    supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('is_active', true).eq('role', 'super_admin'),
  ]);

  const missingMigration = cardsRes.error?.code === 'PGRST202' || exportsRes.error?.code === 'PGRST202';
  const cards = (cardsRes.error ? [] : (cardsRes.data ?? [])) as StaffCardRegistryRow[];
  const exportsLog = (exportsRes.error ? [] : (exportsRes.data ?? [])) as CardPrintExportRow[];
  const staffOptions = (staffRes.data ?? []) as StaffOption[];
  const mediaPrintDetailsEnabled = (settingRes.data?.value as { enabled?: unknown } | undefined)?.enabled === true;
  const originStatus = getPermanentCardOrigin();

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-24 lg:pb-10">
      <div>
        <PageBackLink href="/admin" label="Admin" />
        <h1 className="page-title">Permanent ID cards</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">Pause, replace or print staff ID cards.</p>
        {staffRes.error ? null : (
          <p className="mt-1 text-sm text-muted tabular-nums">{staffCount(staffOptions.filter((s) => s.is_active).length, owners.count)}</p>
        )}
      </div>

      {missingMigration ? (
        <Alert tone="info" className="border-gold/45 bg-gold/[0.1] text-ink">
          This page is waiting for a system update. Contact support.
        </Alert>
      ) : cardsRes.error ? (
        <Alert tone="error">Unable to load the permanent card registry. Please try again.</Alert>
      ) : (
        <CardsView
          cards={cards}
          exportsLog={exportsLog}
          staffOptions={staffOptions}
          mediaPrintDetailsEnabled={mediaPrintDetailsEnabled}
          originStatus={originStatus}
        />
      )}
    </div>
  );
}
