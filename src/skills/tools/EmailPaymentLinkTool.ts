import { LuaTool, Data } from 'lua-cli';
import { z } from 'zod';
import { sendEmail } from '../../lib/email';
import { HOLDS_COLLECTION, HOLD_EXPIRY_HOURS } from './CreateHoldWithPaymentLinkTool';

export default class EmailPaymentLinkTool implements LuaTool {
  name = 'email_payment_link';
  description =
    'Email the deposit payment link to the customer — fallback when payment cannot be completed in the chat.';

  inputSchema = z.object({
    holdId: z.string().describe('The holdId returned by create_hold_and_payment_link'),
  });

  async execute(input: z.infer<typeof this.inputSchema>) {
    const entry = await Data.getEntry(HOLDS_COLLECTION, input.holdId);
    if (!entry) {
      throw new Error(`No hold found with id ${input.holdId}`);
    }
    const hold: any = (entry as any).data ?? entry;

    const body = [
      `Hi ${hold.customerName},`,
      '',
      `Great news — we're holding your spot for your ${hold.eventType} at Buskey Cider on ${hold.eventDate} (${hold.startTime}–${hold.endTime}, ${hold.room}).`,
      '',
      `To lock it in, please pay the $${Number(hold.depositAmount).toFixed(2)} reservation deposit here:`,
      hold.paymentLink,
      '',
      `Heads up: we can hold the slot for ${HOLD_EXPIRY_HOURS} hours. If the deposit isn't received by then, the hold is released automatically — but you're always welcome to rebook.`,
      '',
      `Questions? Just reply to this email or hop back into the chat on buskeycider.com.`,
      '',
      `Cheers,`,
      `Buskey Cider`,
    ].join('\n');

    const email = await sendEmail({
      to: hold.customerEmail,
      subject: `Your Buskey Cider deposit link — ${hold.eventDate}`,
      body,
    });

    return { holdId: input.holdId, paymentLinkEmail: email, expiresAt: hold.expiresAt };
  }
}
