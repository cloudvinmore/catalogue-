import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { Alert } from '@/components/ui/card';
import { requireRole } from '@/lib/auth/session';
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
  const [cardsRes, exportsRes, staffRes, settingRes] = await Promise.all([
    supabase.rpc('owner_list_staff_cards'),
    supabase.rpc('owner_list_card_print_exports', { p_limit: 80 }),
    supabase
      .rpc('staff_profiles')
      .select('id, employee_code, full_name, organisation, is_active')
      .in('role', INTERNAL_ROLES.filter((r) => r !== 'super_admin'))
      .order('employee_code'),
    supabase.from('app_settings').select('value').eq('key', 'allow_media_print_card_details').maybeSingle(),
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
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Control physical 5–6+ year PVC QR tokens independently of Staff IDs, roles, photos, or names. Pause temporarily without breaking the printed card, restore mistakes, reassign tokens, or inspect print-export audit logs.
        </p>
      </div>

      {missingMigration ? (
        <Alert tone="info" className="border-gold/45 bg-gold/[0.1] text-ink">
          Database migration <strong>061_permanent_staff_cards.sql</strong> has not been applied yet. Paste it into the Supabase SQL Editor to enable card pause/restore, reassignment, future redirects, and export audit logs.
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
