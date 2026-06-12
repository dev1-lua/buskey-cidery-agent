import { env, Data } from 'lua-cli';

/**
 * Outbound email via Resend (https://resend.com).
 *
 * Real mode: set RESEND_API_KEY and verify the buskeycider.com domain in Resend
 * so mail can come from events@buskeycider.com.
 *
 * Demo mode (no RESEND_API_KEY): the email is recorded in the 'outbound_emails'
 * Data collection instead of being sent, and the full content is returned so it
 * can be shown in the demo.
 */

const DEFAULT_FROM = 'Buskey Cider Events <events@buskeycider.com>';

export interface SendResult {
  sent: boolean;
  demoMode: boolean;
  to: string;
  subject: string;
  note?: string;
}

export async function sendEmail(input: {
  to: string;
  subject: string;
  body: string;
}): Promise<SendResult> {
  const apiKey = env('RESEND_API_KEY');
  const from = env('EMAIL_FROM') || DEFAULT_FROM;

  if (!apiKey) {
    await Data.create(
      'outbound_emails',
      { ...input, from, status: 'demo_not_sent', queuedAt: new Date().toISOString() },
      `${input.to} ${input.subject}`
    );
    return {
      sent: false,
      demoMode: true,
      to: input.to,
      subject: input.subject,
      note: 'Demo mode — RESEND_API_KEY not configured. Email recorded in the outbound_emails collection but not actually sent.',
    };
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [input.to], subject: input.subject, text: input.body }),
  });
  if (!res.ok) {
    throw new Error(`Email send failed (${res.status}): ${await res.text()}`);
  }

  await Data.create(
    'outbound_emails',
    { ...input, from, status: 'sent', sentAt: new Date().toISOString() },
    `${input.to} ${input.subject}`
  );
  return { sent: true, demoMode: false, to: input.to, subject: input.subject };
}

export function managerEmail(escalationType: 'operations' | 'owner'): string {
  if (escalationType === 'owner') {
    return env('MANAGER_EMAIL_OWNER') || env('MANAGER_EMAIL') || 'kevin@buskeycider.com';
  }
  return env('MANAGER_EMAIL_OPS') || env('MANAGER_EMAIL') || 'kevin@buskeycider.com';
}
