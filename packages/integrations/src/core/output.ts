import { existsSync, mkdirSync, appendFileSync, writeFileSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Raw sync output lives OUTSIDE the repository (real financial data must never be committed).
 * Layout: <out>/<source>/<dataset>.jsonl + manifest.json + structure.json
 */

export function findRepoRoot(startDir: string = dirname(fileURLToPath(import.meta.url))): string | undefined {
  let dir = resolve(startDir);
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export function assertOutsideRepo(outDir: string, repoRoot: string | undefined = findRepoRoot()): string {
  const target = resolve(outDir);
  if (repoRoot) {
    const rel = relative(resolve(repoRoot), target);
    const inside = rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
    if (inside) {
      throw new Error(`Refusing to write private data inside the repository (${repoRoot}). Choose a folder outside it, e.g. ..${sep}Finoryt-private${sep}sync`);
    }
  }
  return target;
}

export interface DatasetMeta {
  endpoint: string;
  description: string;
  historyLimit: string;
}

interface DatasetState extends DatasetMeta {
  count: number;
  files: string[];
}

/** Where a sync writes what it downloads: files on disk (CLI) or memory (app → database). */
export interface SyncSink {
  declare(name: string, meta: DatasetMeta): void;
  append(name: string, records: readonly unknown[]): void;
  writeFile(name: string, relativePath: string, bytes: Uint8Array): string;
  warn(message: string): void;
}

/** Collects datasets in memory; used by the app to persist raw records in PostgreSQL. */
export class MemorySink implements SyncSink {
  readonly datasets = new Map<string, DatasetMeta & { records: unknown[] }>();
  readonly warnings: string[] = [];

  declare(name: string, meta: DatasetMeta): void {
    if (!this.datasets.has(name)) this.datasets.set(name, { ...meta, records: [] });
  }
  append(name: string, records: readonly unknown[]): void {
    const dataset = this.datasets.get(name);
    if (!dataset) throw new Error(`Dataset ${name} not declared`);
    dataset.records.push(...records);
  }
  writeFile(): string {
    throw new Error('Binary files are not supported by the in-memory sink');
  }
  warn(message: string): void {
    this.warnings.push(message);
  }
}

export class SyncOutput implements SyncSink {
  readonly dir: string;
  private readonly datasets = new Map<string, DatasetState>();
  private readonly warnings: string[] = [];
  private readonly startedAt: string;

  constructor(
    outRoot: string,
    readonly source: string,
    readonly adapterVersion: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.dir = join(outRoot, source);
    mkdirSync(this.dir, { recursive: true });
    this.startedAt = this.now().toISOString();
  }

  declare(name: string, meta: DatasetMeta): void {
    if (!this.datasets.has(name)) {
      this.datasets.set(name, { ...meta, count: 0, files: [] });
      writeFileSync(join(this.dir, `${name}.jsonl`), '');
    }
  }

  append(name: string, records: readonly unknown[]): void {
    const state = this.datasets.get(name);
    if (!state) throw new Error(`Dataset ${name} not declared`);
    if (records.length === 0) return;
    appendFileSync(join(this.dir, `${name}.jsonl`), records.map((r) => JSON.stringify(r)).join('\n') + '\n');
    state.count += records.length;
  }

  writeFile(name: string, relativePath: string, bytes: Uint8Array): string {
    const state = this.datasets.get(name);
    if (!state) throw new Error(`Dataset ${name} not declared`);
    const target = join(this.dir, name, relativePath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    state.files.push(join(name, relativePath));
    return target;
  }

  warn(message: string): void {
    this.warnings.push(message);
  }

  finish(extra: Record<string, unknown> = {}): { manifestPath: string; structurePath: string } {
    const manifest = {
      source: this.source,
      adapterVersion: this.adapterVersion,
      startedAt: this.startedAt,
      finishedAt: this.now().toISOString(),
      datasets: Object.fromEntries(this.datasets),
      warnings: this.warnings,
      ...extra,
    };
    const manifestPath = join(this.dir, 'manifest.json');
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    const structurePath = writeStructureSummary(this.dir);
    return { manifestPath, structurePath };
  }
}

// ---------------------------------------------------------------------------
// Structure summary: describes field names and value *shapes* without values,
// so it can be shared to build synthetic fixtures. Only low-cardinality
// enum-like fields listed below have their values counted.
// ---------------------------------------------------------------------------

const ENUM_FIELDS = new Set([
  'type', 'subType', 'side', 'instType', 'state', 'status', 'execType', 'posSide', 'feeCcy', 'ccy', 'tradeQuoteCcy',
  'baseCcy', 'quoteCcy', 'chain', 'Side', 'QuoteCoin', 'BaseCoin', 'FeeToken', 'Type', 'DepositType', 'ChainType',
  'OrderType', 'P2pSide', 'Fiat', 'Coin', 'Symbol', 'symbol', 'coin', 'network', 'commissionAsset', 'isBuyer',
  'isMaker', 'transferType', 'asset', 'instId', 'TransferType', 'PaymentMethods', 'DestinationCoin', 'StakingType',
  'commissionAsset',
]);

export type Shape =
  | 'empty' | 'null' | 'bool' | 'int-string' | 'decimal-string' | 'ms-timestamp' | 's-timestamp'
  | 'number' | 'string' | 'object' | 'array';

export function shapeOf(value: unknown): Shape {
  if (value === null) return 'null';
  if (value === undefined || value === '') return 'empty';
  if (typeof value === 'boolean') return 'bool';
  if (typeof value === 'number') return Number.isInteger(value) && value > 1e12 ? 'ms-timestamp' : 'number';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') return 'object';
  const text = String(value);
  if (/^\d{13}$/.test(text)) return 'ms-timestamp';
  if (/^\d{10}$/.test(text)) return 's-timestamp';
  if (/^-?\d+$/.test(text)) return 'int-string';
  if (/^-?\d+\.\d+$/.test(text)) return 'decimal-string';
  return 'string';
}

interface FieldStats {
  shapes: Record<string, number>;
  values?: Record<string, number>;
  maxDecimals?: number;
}

export interface DatasetStructure {
  records: number;
  fields: Record<string, FieldStats>;
}

export function summarizeRecords(records: Iterable<Record<string, unknown>>): DatasetStructure {
  const fields: Record<string, FieldStats> = {};
  let count = 0;
  for (const record of records) {
    count++;
    for (const [key, value] of Object.entries(record)) {
      const stats = (fields[key] ??= { shapes: {} });
      const shape = shapeOf(value);
      stats.shapes[shape] = (stats.shapes[shape] ?? 0) + 1;
      if (shape === 'decimal-string') {
        const decimals = String(value).split('.')[1]?.length ?? 0;
        stats.maxDecimals = Math.max(stats.maxDecimals ?? 0, decimals);
      }
      if (ENUM_FIELDS.has(key) && (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number')) {
        const values = (stats.values ??= {});
        const label = String(value);
        if (label.length <= 40) values[label] = (values[label] ?? 0) + 1;
      }
    }
  }
  return { records: count, fields };
}

function* readJsonl(path: string): Generator<Record<string, unknown>> {
  const text = readFileSync(path, 'utf8');
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const parsed: unknown = JSON.parse(line);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) yield parsed as Record<string, unknown>;
  }
}

/** Builds structure.json for every *.jsonl in a directory (recursively). */
export function writeStructureSummary(dir: string): string {
  const result: Record<string, DatasetStructure> = {};
  const walk = (current: string): void => {
    for (const entry of readdirSync(current)) {
      const full = join(current, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith('.jsonl')) result[relative(dir, full).split(sep).join('/')] = summarizeRecords(readJsonl(full));
    }
  };
  walk(dir);
  const path = join(dir, 'structure.json');
  writeFileSync(path, JSON.stringify({ note: 'Field names and value shapes only; no amounts, ids, addresses or timestamps.', datasets: result }, null, 2));
  return path;
}
