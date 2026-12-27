/**
 * @fileoverview Validate the fields for one built-in device command.
 * @module services/pixoo/device-action
 */
import { z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';

const score = z.number().int().min(0).max(999);
const positive = z.number().int().positive();

/** A flat root keeps every variant visible to clients that flatten a top-level union. */
export const deviceActionInput = z.object({
  tool: z
    .enum(['timer', 'stopwatch', 'scoreboard', 'noise_meter', 'buzzer'])
    .describe(
      'Timer takes start with seconds or stop. Stopwatch takes start, stop or reset. Noise meter takes start or stop. Scoreboard takes blue and red. Buzzer takes onMs, offMs and totalMs.',
    ),
  action: z
    .enum(['start', 'stop', 'reset'])
    .optional()
    .describe('Required for timer, stopwatch and noise_meter. Only stopwatch accepts reset.'),
  seconds: positive
    .optional()
    .describe('Countdown in whole seconds, required only to start a timer.'),
  blue: score.optional().describe('Blue team score (0–999), required for scoreboard.'),
  red: score.optional().describe('Red team score (0–999), required for scoreboard.'),
  onMs: positive
    .optional()
    .describe('Buzzer on time per cycle in milliseconds, required for buzzer.'),
  offMs: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Buzzer off time per cycle in milliseconds, required for buzzer.'),
  totalMs: positive
    .optional()
    .describe('Total buzzer duration in milliseconds, required for buzzer.'),
});

const startStop = z.enum(['start', 'stop']);
const actions = {
  timer: z.discriminatedUnion('action', [
    z.strictObject({ tool: z.literal('timer'), action: z.literal('start'), seconds: positive }),
    z.strictObject({ tool: z.literal('timer'), action: z.literal('stop') }),
  ]),
  stopwatch: z.strictObject({
    tool: z.literal('stopwatch'),
    action: deviceActionInput.shape.action.unwrap(),
  }),
  noise_meter: z.strictObject({ tool: z.literal('noise_meter'), action: startStop }),
  scoreboard: z.strictObject({ tool: z.literal('scoreboard'), blue: score, red: score }),
  buzzer: z.strictObject({
    tool: z.literal('buzzer'),
    onMs: positive,
    offMs: deviceActionInput.shape.offMs.unwrap(),
    totalMs: positive,
  }),
};

/** Only a complete, unambiguous action reaches the panel. */
export type DeviceAction = z.infer<(typeof actions)[keyof typeof actions]>;

/** Reject irrelevant fields as well as missing ones before writing. */
export function parseDeviceAction(input: z.infer<typeof deviceActionInput>): DeviceAction {
  const parsed = actions[input.tool].safeParse(input);
  if (!parsed.success)
    throw validationError(`Invalid ${input.tool} fields. ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}
