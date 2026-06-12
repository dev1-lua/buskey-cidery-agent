import { LuaTool } from 'lua-cli';
import { z } from 'zod';
import { findConflicts, toISO, isConfigured } from '../../lib/googleCalendar';

export default class CheckAvailabilityTool implements LuaTool {
  name = 'check_calendar_availability';
  description = 'Check the private events calendar for conflicts in a requested date/time window';

  inputSchema = z.object({
    date: z.string().describe("Event date in YYYY-MM-DD format (e.g. '2026-07-03')"),
    startTime: z.string().describe("Start time, 24h HH:MM format, America/New_York (e.g. '18:00')"),
    endTime: z.string().describe("End time, 24h HH:MM format (e.g. '21:00')"),
  });

  async execute(input: z.infer<typeof this.inputSchema>) {
    const startISO = toISO(input.date, input.startTime);
    const endISO = toISO(input.date, input.endTime);

    const conflicts = await findConflicts(startISO, endISO);

    return {
      available: conflicts.length === 0,
      conflicts: conflicts.map((c) => ({
        summary: c.summary,
        start: c.startISO,
        end: c.endISO,
      })),
      calendarMode: isConfigured() ? 'live' : 'demo',
    };
  }
}
