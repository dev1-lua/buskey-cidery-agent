import { LuaTool, Data } from 'lua-cli';
import { z } from 'zod';
import { updateEvent } from '../../lib/googleCalendar';
import { sendEmail } from '../../lib/email';
import { HOLDS_COLLECTION } from './CreateHoldWithPaymentLinkTool';

export default class ConfirmBookingTool implements LuaTool {
  name = 'confirm_booking';
  description =
    'Convert a hold into a confirmed booking once the deposit is paid: updates the calendar and emails the customer the event agreement.';

  inputSchema = z.object({
    holdId: z.string().describe('The holdId returned by create_hold_and_payment_link'),
  });

  async execute(input: z.infer<typeof this.inputSchema>) {
    const entry = await Data.getEntry(HOLDS_COLLECTION, input.holdId);
    if (!entry) {
      throw new Error(`No hold found with id ${input.holdId}`);
    }
    const hold: any = (entry as any).data ?? entry;

    if (hold.status === 'released') {
      return {
        confirmed: false,
        reason: 'This hold already expired and was released. Re-check availability and create a new hold.',
      };
    }

    await updateEvent(hold.calendarEventId, {
      summary: `[CONFIRMED] ${hold.eventType} — ${hold.customerName} (${hold.headcount} ppl, ${hold.room})`,
      description: [
        `CONFIRMED — deposit paid`,
        `Contact: ${hold.customerEmail}${hold.customerPhone ? ' / ' + hold.customerPhone : ''}`,
        `Deposit: $${Number(hold.depositAmount).toFixed(2)}${hold.discountsApplied ? ' (' + hold.discountsApplied + ')' : ''}`,
        hold.drinkMinimum ? `Drink minimum: ${hold.drinkMinimum}` : '',
        hold.tabPreference ? `Tab: ${hold.tabPreference}` : '',
        hold.addOns ? `Add-ons: ${hold.addOns}` : '',
        hold.notes ? `Notes: ${hold.notes}` : '',
        'Confirmed by the Buskey booking agent.',
      ]
        .filter(Boolean)
        .join('\n'),
    });

    await entry.update({ status: 'confirmed', confirmedAt: new Date().toISOString() });

    const body = [
      `Hi ${hold.customerName},`,
      '',
      `Your private event at Buskey Cider is confirmed! Here's everything in one place:`,
      '',
      `EVENT SUMMARY`,
      `- Event: ${hold.eventType}`,
      `- Date: ${hold.eventDate}, ${hold.startTime}–${hold.endTime}`,
      `- Space: ${hold.room}`,
      `- Estimated headcount: ${hold.headcount}`,
      '',
      `PAYMENT`,
      `- Reservation fee paid: $${Number(hold.depositAmount).toFixed(2)} (non-refundable)`,
      hold.discountsApplied ? `- Discounts applied: ${hold.discountsApplied}` : '',
      '',
      `DRINKS`,
      hold.drinkMinimum ? `- Drink minimum: ${hold.drinkMinimum}` : `- Drink minimum: $10 per head`,
      hold.tabPreference ? `- Tab structure: ${hold.tabPreference}` : '',
      `- If the group doesn't reach the minimum, the difference is added at the end (to-go cider and merch count toward it; gift cards don't).`,
      '',
      hold.addOns ? `ADD-ONS\n- ${hold.addOns}\n` : '',
      `HOUSE RULES & TERMS`,
      `- Setup: complimentary 30 minutes before your start time; additional setup time is $1/minute, prepaid.`,
      `- Decorations: balloons, table coverings, and magnet-hung items welcome. No confetti, glitter, or glue.`,
      `- Teardown is the host's responsibility.`,
      `- Outside food and caterers are welcome (no in-house food currently).`,
      `- Overtime: $50 per 30 minutes if the event runs over and we're able to allow it.`,
      `- The deposit is non-refundable; there's no additional charge for no-shows.`,
      '',
      `We can't wait to host you!`,
      '',
      `Cheers,`,
      `Buskey Cider`,
      `2910 W Leigh St, Richmond, VA (Scott's Addition)`,
    ]
      .filter((line) => line !== '')
      .join('\n');

    const email = await sendEmail({
      to: hold.customerEmail,
      subject: `Confirmed: ${hold.eventType} at Buskey Cider — ${hold.eventDate}`,
      body,
    });

    return {
      confirmed: true,
      holdId: input.holdId,
      calendarUpdated: true,
      confirmationEmail: email,
    };
  }
}
