// The recorded run and the table, straight from the results file, so no number on the page is typed by hand.

import summary from '../results/summary.json';

export interface Spread { median: number; min: number; max: number }
export interface Arm { inputTokens: number; cachedTokens: number; inputCost: number }
export interface Point { question: number; off: Arm; on: Arm }

const ZERO: Arm = { inputTokens: 0, cachedTokens: 0, inputCost: 0 };
const plus = (a: Arm, b: Arm): Arm => ({
  inputTokens: a.inputTokens + b.inputTokens, cachedTokens: a.cachedTokens + b.cachedTokens, inputCost: a.inputCost + b.inputCost,
});

// The running totals after each question, from 0.
export const race: Point[] = summary.recorded.questions.reduce<Point[]>((points, { question, off, on }) => {
  const last = points.at(-1)!;
  return [...points, { question, off: plus(last.off, off), on: plus(last.on, on) }];
}, [{ question: 0, off: ZERO, on: ZERO }]);

export const rows = summary.rows as { questions: number; repeats: number; off: Record<string, Spread>; on: Record<string, Spread>; inputSaving: Spread }[];
export const five = rows.find(({ questions }) => questions === 5)!;
export const oneCall = summary.oneCall;
// Null until the run with the 6 minute gap is complete.
export const expiredSaving = (summary.expired?.inputSaving ?? null) as Spread | null;
export const date = new Date(summary.recorded.run).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export const whole = (value: number) => Math.round(value).toLocaleString('en-US');
export const cents = (value: number) => `${(value * 100).toFixed(1)}¢`;
export const percent = (value: number) => `${Math.round(value * 100)}%`;
export const range = ({ median, min, max }: Spread, write: (value: number) => string) => (
  write(min) === write(max) ? write(median) : `${write(median)} (${write(min)} to ${write(max)})`);
