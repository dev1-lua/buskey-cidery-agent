import { LuaTool } from 'lua-cli';
import { z } from 'zod';
import { sendEmail, managerEmail } from '../../lib/email';

export default class SendEscalationEmailTool implements LuaTool {
  name = 'send_escalation_email';
  description =
    'Email a manager when a booking needs human sign-off (Mon/Tue requests, buyouts, last-Friday conflicts, nonprofit exceptions, outside-hours requests, anything unusual).';

  inputSchema = z.object({
    escalationType: z
      .enum(['operations', 'owner'])
      .describe("'operations' for day-to-day calls (scheduling exceptions, outside-hours); 'owner' for owner-level decisions (buyouts, pricing exceptions)"),
    reason: z.string().describe('One-line reason this needs human sign-off'),
    customerName: z.string().describe('Customer full name'),
    customerEmail: z.string().describe('Customer email'),
    customerPhone: z.string().optional().describe('Customer phone'),
    eventDate: z.string().optional().describe('Requested date, YYYY-MM-DD'),
    eventTime: z.string().optional().describe("Requested time window (e.g. '18:00-21:00')"),
    eventType: z.string().optional().describe('Type of event'),
    headcount: z.number().int().optional().describe('Estimated headcount'),
    spaceRequested: z.string().optional().describe('Space requested'),
    discounts: z.string().optional().describe('Any discounts that would apply'),
    details: z.string().optional().describe('Anything else the manager should know'),
  });

  async execute(input: z.infer<typeof this.inputSchema>) {
    const to = managerEmail(input.escalationType);

    const body = [
      `A booking request needs your sign-off.`,
      '',
      `WHY: ${input.reason}`,
      '',
      `CUSTOMER`,
      `- Name: ${input.customerName}`,
      `- Email: ${input.customerEmail}`,
      input.customerPhone ? `- Phone: ${input.customerPhone}` : '',
      '',
      `REQUEST`,
      input.eventDate ? `- Date: ${input.eventDate}` : '',
      input.eventTime ? `- Time: ${input.eventTime}` : '',
      input.eventType ? `- Event: ${input.eventType}` : '',
      input.headcount ? `- Headcount: ${input.headcount}` : '',
      input.spaceRequested ? `- Space: ${input.spaceRequested}` : '',
      input.discounts ? `- Discounts that would apply: ${input.discounts}` : '',
      input.details ? `\nNOTES\n${input.details}` : '',
      '',
      `— Buskey booking agent`,
    ]
      .filter((line) => line !== '')
      .join('\n');

    const email = await sendEmail({
      to,
      subject: `[Booking escalation] ${input.reason}`,
      body,
    });

    return { escalatedTo: to, escalationType: input.escalationType, email };
  }
}
