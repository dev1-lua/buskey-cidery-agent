import { LuaSkill } from 'lua-cli';
import CheckAvailabilityTool from './tools/CheckAvailabilityTool';
import CreateHoldWithPaymentLinkTool from './tools/CreateHoldWithPaymentLinkTool';
import ConfirmBookingTool from './tools/ConfirmBookingTool';
import EmailPaymentLinkTool from './tools/EmailPaymentLinkTool';
import SendEscalationEmailTool from './tools/SendEscalationEmailTool';

const bookingSkill = new LuaSkill({
  name: 'event-booking-ops',
  description:
    'Operational tools for Buskey Cider private event bookings: calendar availability, 12-hour holds, Shopify deposit links, confirmation emails, and manager escalations.',
  context: `
    Tools that execute the Buskey Cider booking flow. The persona defines all
    pricing, availability, and discount rules — these tools carry out the result.

    Tool Usage:
    - check_calendar_availability: Use BEFORE quoting any date/time as available, and again right before placing a hold. Returns conflicts if any.
    - create_hold_and_payment_link: Use once the customer has agreed to the full quote and you have all intake info. Places a 12-hour hold on the calendar and returns the Shopify deposit payment link. Share the link directly in the chat — ALWAYS as a markdown link with short friendly anchor text, e.g. [Complete your $200 deposit here](paymentLink). NEVER paste the raw URL as visible text; it is long and ugly.
    - email_payment_link: Use if the customer prefers to pay later or can't pay in chat — emails them the same link with the 12-hour expiry explained.
    - confirm_booking: Use when the customer says they've completed the deposit payment. Marks the calendar event confirmed and sends the full confirmation/agreement email automatically.
    - send_escalation_email: Use for anything requiring manager sign-off per the persona rules. Tell the customer a manager will follow up within a day.

    Guidelines:
    - Times are America/New_York. Convert phrases like "6pm" to 24h HH:MM.
    - depositAmount = reservation fee after discounts + prepaid add-ons (projector, extra setup minutes).
    - Always quote the deposit amount in chat before creating the hold.
    - Deposits automatically round DOWN to the nearest $25 in the customer's favour (e.g. a 15%-discounted $212.50 fee becomes $200). If the result includes roundedFrom, quote the customer the FINAL rounded amount as their deposit — frame it as a small round-down in their favour.
    - After creating a hold, tell the customer the slot is held "for the next 12 hours" — never quote raw UTC timestamps like the expiresAt field.
    - If a tool result includes demoMode/note fields, do not read them out to the customer — they are internal flags.
  `,
  tools: [
    new CheckAvailabilityTool(),
    new CreateHoldWithPaymentLinkTool(),
    new ConfirmBookingTool(),
    new EmailPaymentLinkTool(),
    new SendEscalationEmailTool(),
  ],
});

export default bookingSkill;
