'use client';

import { MessageCircle, Phone, UserPlus } from 'lucide-react';
import { Credential, CredentialPortrait } from '@/components/staff/credential';
import type { PublicStaffCard } from '@/lib/staff-card';
import { dialDigits, formatDialNumber } from '@/lib/staff-pass';

type ActiveCard = Extract<PublicStaffCard, { status: 'ACTIVE' }>;
type TrackedEvent = 'CALL' | 'WHATSAPP' | 'VCARD' | 'EMERGENCY_CALL' | 'FLIP';

const secondary =
  'press-sm flex min-h-12 items-center justify-center gap-2 rounded-full border border-line-strong/70 bg-surface px-2 text-center text-[13px] leading-tight font-semibold text-ink shadow-contact hover:bg-tint/60';

function sendCardEvent(token: string, event: TrackedEvent) {
  if (typeof window === 'undefined' || !token) return;
  const payload = JSON.stringify({ token, event });
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' });
      if (navigator.sendBeacon('/api/id-card/event', blob)) return;
    }
    void fetch('/api/id-card/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Never interrupt dialing, WhatsApp, or contact download.
  }
}

/**
 * Interactive public active pass with silent sendBeacon analytics for Call, WhatsApp, Save Contact, Emergency Call, and Flip.
 */
export function TrackedActiveCard({
  card,
  token,
  checked,
}: {
  card: ActiveCard;
  token: string;
  checked: string;
}) {
  const digits = card.phone ? dialDigits(card.phone) : null;

  return (
    <Credential
      person={{
        full_name: card.full_name,
        designation: card.designation,
        department: card.department,
        organisation: card.organisation,
        employee_code: card.employee_code,
        doj: card.doj,
        blood_group: card.bloodGroup,
        emergency_phone: card.emergencyPhone,
      }}
      portrait={<CredentialPortrait name={card.full_name} src={card.photoUrl} priority />}
      checked={checked}
      deskPhone={card.deskPhone}
      sweep
      pendulum
      onFlip={(toBack) => {
        if (toBack) sendCardEvent(token, 'FLIP');
      }}
      onEmergencyCall={() => sendCardEvent(token, 'EMERGENCY_CALL')}
      actions={
        digits ? (
          <div className="flex flex-col gap-3">
            <a
              href={`tel:+${digits}`}
              onClick={() => sendCardEvent(token, 'CALL')}
              className="press-sm flex min-h-[52px] items-center justify-center gap-2.5 rounded-full bg-primary px-5 text-[15px] font-semibold text-on-primary shadow-float hover:bg-primary-hover"
            >
              <Phone className="size-5 shrink-0" aria-hidden />
              <span>
                Call now <span className="font-normal tabular-nums text-on-primary/85">· {formatDialNumber(digits)}</span>
              </span>
            </a>
            <div className="grid grid-cols-2 gap-3">
              <a
                href={`https://wa.me/${digits}`}
                rel="noreferrer"
                onClick={() => sendCardEvent(token, 'WHATSAPP')}
                className={secondary}
              >
                <MessageCircle className="size-[18px] shrink-0" aria-hidden /> WhatsApp
              </a>
              <a
                href={`/id/${token}/vcard`}
                download
                onClick={() => sendCardEvent(token, 'VCARD')}
                className={secondary}
              >
                <UserPlus className="size-[18px] shrink-0" aria-hidden /> Save contact
              </a>
            </div>
          </div>
        ) : null
      }
    />
  );
}
