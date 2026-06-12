import { createSign } from 'crypto';
import { env, Data } from 'lua-cli';

/**
 * Google Calendar helper for the private events calendar.
 *
 * Real mode: service-account JWT auth (set GOOGLE_SA_EMAIL, GOOGLE_SA_PRIVATE_KEY,
 * GOOGLE_CALENDAR_ID — the calendar must be shared with the service account).
 *
 * Demo mode (any env var missing): events are persisted in the 'demo_calendar_events'
 * Data collection so conflict checks, holds, and releases behave realistically
 * without touching a real calendar.
 */

export const TIMEZONE = 'America/New_York';

const DEMO_COLLECTION = 'demo_calendar_events';

export interface CalendarEvent {
  id: string;
  summary: string;
  startISO: string;
  endISO: string;
  demoMode: boolean;
}

export function isConfigured(): boolean {
  return Boolean(env('GOOGLE_SA_EMAIL') && env('GOOGLE_SA_PRIVATE_KEY') && env('GOOGLE_CALENDAR_ID'));
}

/** Offset suffix (e.g. -04:00) for a date in America/New_York, DST-aware. */
export function nyOffset(date: string): string {
  const noonUTC = new Date(`${date}T12:00:00Z`);
  const part = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE,
    timeZoneName: 'longOffset',
  })
    .formatToParts(noonUTC)
    .find((p) => p.type === 'timeZoneName');
  const match = part?.value.match(/GMT([+-]\d{2}:\d{2})/);
  return match ? match[1] : '-05:00';
}

/** Build an ISO timestamp from 'YYYY-MM-DD' + 'HH:MM' interpreted as New York local time. */
export function toISO(date: string, time: string): string {
  return `${date}T${time}:00${nyOffset(date)}`;
}

async function getAccessToken(): Promise<string> {
  const saEmail = env('GOOGLE_SA_EMAIL');
  const privateKey = String(env('GOOGLE_SA_PRIVATE_KEY')).replace(/\\n/g, '\n');
  const now = Math.floor(Date.now() / 1000);

  const b64 = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const header = b64({ alg: 'RS256', typ: 'JWT' });
  const claims = b64({
    iss: saEmail,
    scope: 'https://www.googleapis.com/auth/calendar',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  });

  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  const signature = signer.sign(privateKey, 'base64url');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claims}.${signature}`,
    }).toString(),
  });
  if (!res.ok) {
    throw new Error(`Google auth failed (${res.status}): ${await res.text()}`);
  }
  const json = await res.json();
  return json.access_token;
}

function calendarUrl(path = ''): string {
  const calId = encodeURIComponent(env('GOOGLE_CALENDAR_ID'));
  return `https://www.googleapis.com/calendar/v3/calendars/${calId}/events${path}`;
}

function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return new Date(aStart) < new Date(bEnd) && new Date(aEnd) > new Date(bStart);
}

/** Events on the calendar that overlap the given window. */
export async function findConflicts(startISO: string, endISO: string): Promise<CalendarEvent[]> {
  if (!isConfigured()) {
    const { data } = await Data.get(DEMO_COLLECTION, {}, 1, 200);
    return (data || [])
      .map((entry: any) => ({ entry, d: entry.data ?? entry }))
      .filter(({ d }: any) => d.status !== 'cancelled' && overlaps(startISO, endISO, d.startISO, d.endISO))
      .map(({ entry, d }: any) => ({
        id: entry.id,
        summary: d.summary,
        startISO: d.startISO,
        endISO: d.endISO,
        demoMode: true,
      }));
  }

  const token = await getAccessToken();
  const params = new URLSearchParams({
    timeMin: new Date(startISO).toISOString(),
    timeMax: new Date(endISO).toISOString(),
    singleEvents: 'true',
    maxResults: '50',
  });
  const res = await fetch(`${calendarUrl()}?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Calendar list failed (${res.status}): ${await res.text()}`);
  const json = await res.json();
  return (json.items || [])
    .filter((e: any) => e.status !== 'cancelled')
    .map((e: any) => ({
      id: e.id,
      summary: e.summary || '(untitled)',
      startISO: e.start?.dateTime || e.start?.date,
      endISO: e.end?.dateTime || e.end?.date,
      demoMode: false,
    }));
}

export async function createEvent(input: {
  summary: string;
  description: string;
  startISO: string;
  endISO: string;
}): Promise<CalendarEvent> {
  if (!isConfigured()) {
    const entry = await Data.create(
      DEMO_COLLECTION,
      { ...input, status: 'active' },
      `${input.summary} ${input.startISO}`
    );
    return { id: entry.id, summary: input.summary, startISO: input.startISO, endISO: input.endISO, demoMode: true };
  }

  const token = await getAccessToken();
  const res = await fetch(calendarUrl(), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      summary: input.summary,
      description: input.description,
      start: { dateTime: input.startISO, timeZone: TIMEZONE },
      end: { dateTime: input.endISO, timeZone: TIMEZONE },
    }),
  });
  if (!res.ok) throw new Error(`Calendar create failed (${res.status}): ${await res.text()}`);
  const json = await res.json();
  return { id: json.id, summary: json.summary, startISO: input.startISO, endISO: input.endISO, demoMode: false };
}

export async function updateEvent(
  eventId: string,
  fields: { summary?: string; description?: string }
): Promise<void> {
  if (!isConfigured()) {
    await Data.update(DEMO_COLLECTION, eventId, fields);
    return;
  }
  const token = await getAccessToken();
  const res = await fetch(calendarUrl(`/${encodeURIComponent(eventId)}`), {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
  });
  if (!res.ok) throw new Error(`Calendar update failed (${res.status}): ${await res.text()}`);
}

export async function deleteEvent(eventId: string): Promise<void> {
  if (!isConfigured()) {
    await Data.delete(DEMO_COLLECTION, eventId);
    return;
  }
  const token = await getAccessToken();
  const res = await fetch(calendarUrl(`/${encodeURIComponent(eventId)}`), {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  // 410 = already gone; treat as success
  if (!res.ok && res.status !== 410) {
    throw new Error(`Calendar delete failed (${res.status}): ${await res.text()}`);
  }
}
