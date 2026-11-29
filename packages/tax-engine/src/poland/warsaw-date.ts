/**
 * Local calendar date in Europe/Warsaw for an instant. Event dates drive the tax year and the NBP rate date
 * (assumption: the Warsaw local date is "the day of revenue/cost"; see docs/tax/advisor-questions.md Q6).
 */
const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' });

export function warsawLocalDate(instant: number | string | Date): string {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(date.getTime())) throw new RangeError(`Invalid instant: ${String(instant)}`);
  return formatter.format(date); // en-CA → YYYY-MM-DD
}
