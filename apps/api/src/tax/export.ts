/**
 * CSV exports of a report snapshot (#24): built only from the stored snapshot (what the user saw), so the
 * detail rows always reconcile with the summary. Event context (type, account, date) is joined read-only.
 */
import type { PrismaClient } from '@finoryt/database';
import type { CalculationInput, CalculationResult } from '@finoryt/tax-engine';
import { toCsv } from './csv.js';

export type ExportKind = 'summary' | 'detail';

const SUMMARY_FIELDS = ['revenue', 'costsYear', 'costsPrior', 'income', 'excessCosts', 'taxBase', 'rate', 'tax', 'foreignTax', 'taxDue'] as const;

export async function buildExport(prisma: PrismaClient, userId: string, snapshotId: string, kind: ExportKind): Promise<{ filename: string; csv: string } | null> {
  const snapshot = await prisma.reportSnapshot.findFirst({ where: { id: snapshotId, userId } });
  if (!snapshot) return null;
  const result = snapshot.result as unknown as CalculationResult;
  const meta = [
    ['tax_year', snapshot.taxYear],
    ['status', result.status],
    ['rule_set', result.ruleSetId],
    ['engine_version', result.engineVersion],
    ['input_hash', result.inputHash],
    ['calculated_at', snapshot.createdAt.toISOString()],
    ['notice', result.status === 'FINAL' ? 'Calculation, not tax advice' : 'PRELIMINARY calculation — not tax advice; see blockers'],
  ];
  const stamp = snapshot.createdAt.toISOString().slice(0, 10);

  if (kind === 'summary') {
    const rows: unknown[][] = SUMMARY_FIELDS.map((f) => ['field', f, result.fieldNumbers?.[f] ?? '', result.labelsPl[f], result.fields?.[f] ?? '']);
    for (const b of result.blockers) rows.push(['blocker', b.code, '', b.message, (b.entryIds ?? []).join(' ')]);
    for (const w of result.warnings) rows.push(['warning', w.code, '', w.message, '']);
    for (const [k, v] of meta) rows.push(['meta', k, '', '', v]);
    return { filename: `finoryt-pit38-${snapshot.taxYear}-summary-${stamp}.csv`, csv: toCsv(['type', 'key', 'poz', 'label_pl', 'value'], rows) };
  }

  const input = snapshot.input as unknown as CalculationInput;
  const byId = new Map(input.entries.map((e) => [e.id, e]));
  const eventIds = [...new Set(result.entries.map((e) => e.id.split(':').slice(0, -1).join(':')))];
  const events = await prisma.ledgerEvent.findMany({ where: { id: { in: eventIds }, userId }, include: { account: { select: { label: true, source: true } } } });
  const eventById = new Map(events.map((e) => [e.id, e]));
  const blockersByEntry = new Map<string, string[]>();
  for (const b of result.blockers) for (const id of b.entryIds ?? []) blockersByEntry.set(id, [...(blockersByEntry.get(id) ?? []), b.code]);

  const rows = result.entries.map((e) => {
    const eventId = e.id.split(':').slice(0, -1).join(':');
    const ev = eventById.get(eventId);
    const entry = byId.get(e.id);
    return [
      e.id,
      eventId,
      entry?.localDate ?? '',
      ev?.occurredAt.toISOString() ?? '',
      ev ? `${ev.account.label} (${ev.account.source})` : '',
      ev?.type ?? '',
      e.taxKind,
      e.field ?? '',
      e.included ? 'yes' : 'no',
      entry?.amount ?? '',
      entry?.currency ?? '',
      e.conversion?.mid ?? '',
      e.conversion?.table ?? '',
      e.conversion?.effectiveDate ?? '',
      e.pln ?? '',
      (blockersByEntry.get(e.id) ?? []).join(' '),
    ];
  });
  return {
    filename: `finoryt-pit38-${snapshot.taxYear}-detail-${stamp}.csv`,
    csv: toCsv(['entry_id', 'event_id', 'local_date', 'occurred_at_utc', 'account', 'event_type', 'tax_kind', 'field', 'included', 'amount', 'currency', 'nbp_mid', 'nbp_table', 'nbp_date', 'pln', 'blockers'], rows),
  };
}
