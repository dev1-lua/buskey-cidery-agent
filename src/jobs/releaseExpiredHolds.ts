import { LuaJob, Data } from 'lua-cli';
import { deleteEvent } from '../lib/googleCalendar';
import { sendEmail } from '../lib/email';
import { HOLDS_COLLECTION } from '../skills/tools/CreateHoldWithPaymentLinkTool';

/**
 * Releases calendar holds whose 12-hour payment window has lapsed.
 * Runs every 30 minutes; each hold stores its own expiresAt timestamp.
 */
const releaseExpiredHolds = new LuaJob({
  name: 'release-expired-holds',
  description: 'Release 12-hour calendar holds where the deposit was never paid',

  schedule: {
    type: 'interval',
    seconds: 1800,
  },

  execute: async () => {
    const { data } = await Data.get(HOLDS_COLLECTION, {}, 1, 200);
    const now = new Date();

    const released: string[] = [];
    const errors: string[] = [];

    for (const entry of data || []) {
      const hold: any = (entry as any).data ?? entry;
      if (hold.status !== 'pending_payment') continue;
      if (!hold.expiresAt || new Date(hold.expiresAt) > now) continue;

      try {
        if (hold.calendarEventId) {
          await deleteEvent(hold.calendarEventId);
        }
        await (entry as any).update({ status: 'released', releasedAt: now.toISOString() });

        if (hold.customerEmail) {
          await sendEmail({
            to: hold.customerEmail,
            subject: `Your held slot at Buskey Cider has been released`,
            body: [
              `Hi ${hold.customerName},`,
              '',
              `We held ${hold.eventDate} (${hold.startTime}–${hold.endTime}) for your ${hold.eventType}, but since the deposit wasn't received within 12 hours, the hold has been released.`,
              '',
              `No worries at all — if you'd still like the date, hop back into the chat at buskeycider.com and we'll check availability and get you rebooked.`,
              '',
              `Cheers,`,
              `Buskey Cider`,
            ].join('\n'),
          });
        }

        released.push(`${hold.customerName} — ${hold.eventDate}`);
      } catch (err: any) {
        errors.push(`${(entry as any).id}: ${err.message}`);
      }
    }

    return {
      success: errors.length === 0,
      checked: (data || []).length,
      released,
      errors,
    };
  },
});

export default releaseExpiredHolds;
