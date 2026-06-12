import { LuaTool, Data } from 'lua-cli';
import { z } from 'zod';
import { findConflicts, createEvent, toISO } from '../../lib/googleCalendar';
import { getDepositPaymentLink } from '../../lib/shopify';

export const HOLDS_COLLECTION = 'event_holds';
export const HOLD_EXPIRY_HOURS = 12;

export default class CreateHoldWithPaymentLinkTool implements LuaTool {
  name = 'create_hold_and_payment_link';
  description =
    'Place a 12-hour hold on the private events calendar and generate a Shopify payment link for the deposit. Use after the full quote is agreed.';

  inputSchema = z.object({
    customerName: z.string().describe('Customer full name'),
    customerEmail: z.string().describe('Customer email address'),
    customerPhone: z.string().optional().describe('Customer phone number'),
    eventDate: z.string().describe('Event date, YYYY-MM-DD'),
    startTime: z.string().describe('Start time, 24h HH:MM'),
    endTime: z.string().describe('End time, 24h HH:MM'),
    room: z
      .enum(['back-room', 'front-room', 'grouped-tables'])
      .describe('Which space is being reserved'),
    eventType: z.string().describe("Type of event (e.g. 'graduation party')"),
    headcount: z.number().int().positive().describe('Estimated headcount'),
    depositAmount: z
      .number()
      .positive()
      .describe('Total deposit in USD: reservation fee after discounts, plus any prepaid add-ons'),
    discountsApplied: z.string().optional().describe("Discounts applied (e.g. 'Cider Club 15%')"),
    drinkMinimum: z.string().optional().describe("Drink minimum agreed (e.g. '$10/head, ~$500 total')"),
    tabPreference: z.string().optional().describe('Drink tickets / house tab / individual tabs'),
    addOns: z.string().optional().describe("Add-ons included (e.g. 'projector $25')"),
    notes: z.string().optional().describe('Any special requirements or notes'),
  });

  async execute(input: z.infer<typeof this.inputSchema>) {
    const startISO = toISO(input.eventDate, input.startTime);
    const endISO = toISO(input.eventDate, input.endTime);

    // Re-check availability at the moment of booking so two chats can't double-book.
    const conflicts = await findConflicts(startISO, endISO);
    if (conflicts.length > 0) {
      return {
        created: false,
        reason: 'The requested window now conflicts with another event on the calendar.',
        conflicts: conflicts.map((c) => ({ summary: c.summary, start: c.startISO, end: c.endISO })),
      };
    }

    const expiresAt = new Date(Date.now() + HOLD_EXPIRY_HOURS * 3600 * 1000).toISOString();

    const calendarEvent = await createEvent({
      summary: `[HOLD] ${input.eventType} — ${input.customerName} (${input.headcount} ppl, ${input.room})`,
      description: [
        `12-HOUR HOLD — auto-releases if deposit not received by ${expiresAt}`,
        `Contact: ${input.customerEmail}${input.customerPhone ? ' / ' + input.customerPhone : ''}`,
        `Deposit: $${input.depositAmount.toFixed(2)}${input.discountsApplied ? ' (' + input.discountsApplied + ')' : ''}`,
        input.drinkMinimum ? `Drink minimum: ${input.drinkMinimum}` : '',
        input.tabPreference ? `Tab: ${input.tabPreference}` : '',
        input.addOns ? `Add-ons: ${input.addOns}` : '',
        input.notes ? `Notes: ${input.notes}` : '',
        'Created by the Buskey booking agent.',
      ]
        .filter(Boolean)
        .join('\n'),
      startISO,
      endISO,
    });

    const orderNote = `Event deposit: ${input.eventType} — ${input.customerName}, ${input.eventDate} ${input.startTime}-${input.endTime}, ${input.room}, ${input.headcount} ppl`;
    const payment = await getDepositPaymentLink(input.depositAmount, orderNote);

    const hold = await Data.create(
      HOLDS_COLLECTION,
      {
        ...input,
        depositAmount: Number(payment.amount),
        startISO,
        endISO,
        calendarEventId: calendarEvent.id,
        paymentLink: payment.paymentLink,
        status: 'pending_payment',
        expiresAt,
        createdAt: new Date().toISOString(),
      },
      `${input.customerName} ${input.eventType} ${input.eventDate}`
    );

    return {
      created: true,
      holdId: hold.id,
      paymentLink: payment.paymentLink,
      depositAmount: `$${payment.amount}`,
      roundedFrom: payment.roundedFrom ? `$${payment.roundedFrom}` : undefined,
      expiresAt,
      calendarMode: calendarEvent.demoMode ? 'demo' : 'live',
      paymentMode: payment.demoMode ? 'demo' : 'live',
      note: payment.note,
      displayInstruction: `Present the payment link as a markdown link with friendly anchor text, e.g. [Complete your $${payment.amount} deposit here](${payment.paymentLink}) — never show the raw URL as text.`,
    };
  }
}
