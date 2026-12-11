import type { Batch, Product } from '../types/farm';
import type { FarmUnit } from '../types/farmConfig';
import { extractPenFromBatchId, extractPenFromProductName } from './farmCalculations';
import { isEggItem } from './inventoryCategories';

export type HistoricalSourceRow = {
  date: string;
  receivedDate: string;
  ageAtArrival: number;
  pen: string;
  feedKg: number;
  crates: number;
  pieces: number;
  mortality: number;
  eggWeight: number;
  bodyWeight: number;
  breed: string;
  birdType: string;
  hatchery: string;
};

export type HistoricalBatchPlan = {
  pen: string;
  receivedDate: string;
  ageAtArrival: number;
  breed: string;
  rows: HistoricalSourceRow[];
  batch?: Batch;
};

function isValidYmd(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

export function parseHistoricalDate(value: string): string {
  const cleaned = value.trim().replace(/^[A-Za-z]+,\s*/, '');
  if (!cleaned) throw new Error(`Invalid date: ${value}`);

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleaned);
  if (isoMatch) {
    const [, yStr, mStr, dStr] = isoMatch;
    if (!isValidYmd(Number(yStr), Number(mStr), Number(dStr))) {
      throw new Error(`Invalid date: ${value}`);
    }
    return cleaned;
  }

  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(cleaned);
  if (slashMatch) {
    const first = Number(slashMatch[1]);
    const second = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    // Support DD/MM/YYYY cleanly when day > 12 (or default DD/MM/YYYY for regional spreadsheets)
    const day = first > 12 || second <= 12 ? first : second;
    const month = first > 12 || second <= 12 ? second : first;
    if (!isValidYmd(year, month, day)) {
      throw new Error(`Invalid date: ${value}`);
    }
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  const parsed = new Date(cleaned);
  if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid date: ${value}`);
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
}

function parseNumber(value: string, column: string, line: number): number {
  const parsed = Number(value.trim().replace(/,/g, ''));
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Line ${line}: invalid ${column} value "${value}".`);
  }
  return parsed;
}

export function normalizeHistoricalPen(rawBatchPlaceholder: string, line: number): string {
  const trimmed = rawBatchPlaceholder.trim();
  const penMatch = trimmed.match(/Pen\s*(\d+)/i);
  if (penMatch) return `Pen ${penMatch[1]}`;
  const fallback = extractPenFromBatchId(trimmed).replace(/\s+/g, ' ').trim();
  if (!fallback) {
    throw new Error(`Line ${line}: cannot read pen or unit from the placeholder batch ID.`);
  }
  return fallback;
}

export function parseHistoricalTsv(text: string): HistoricalSourceRow[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) throw new Error('The selected file has no data rows.');
  const headers = lines[0].split('\t').map((header) => header.trim().toLowerCase());
  const index = (name: string) => headers.indexOf(name.toLowerCase());
  const columns = {
    date: index('date'),
    age: index('Age on arrival'),
    received: index('received date'),
    batchId: index('Batch id (Autogenerate)'),
    feed: index('Feed(kg)'),
    crates: index('Egg(crate)'),
    pieces: index('Egg(Pieces)'),
    mortality: index('Mortality'),
    eggWeight: index('Egg weight'),
    bodyWeight: index('body weight'),
    breed: index('breed'),
    birdType: index('Bird type'),
    hatchery: index('Hatchery'),
  };
  const missing = Object.entries(columns).filter(([, col]) => col < 0).map(([name]) => name);
  if (missing.length) throw new Error(`Missing columns: ${missing.join(', ')}.`);
  const records = new Map<string, HistoricalSourceRow>();
  return lines.slice(1).map((line, offset) => {
    const lineNo = offset + 2;
    const values = line.split('\t');
    const get = (key: keyof typeof columns) => values[columns[key]]?.trim() ?? '';
    const pen = normalizeHistoricalPen(get('batchId'), lineNo);
    const row: HistoricalSourceRow = {
      date: parseHistoricalDate(get('date')),
      receivedDate: parseHistoricalDate(get('received')),
      ageAtArrival: get('age') ? parseNumber(get('age'), 'age on arrival', lineNo) : 0,
      pen,
      feedKg: parseNumber(get('feed'), 'feed kg', lineNo),
      crates: parseNumber(get('crates'), 'egg crates', lineNo),
      pieces: parseNumber(get('pieces'), 'egg pieces', lineNo),
      mortality: parseNumber(get('mortality'), 'mortality', lineNo),
      eggWeight: get('eggWeight') ? parseNumber(get('eggWeight'), 'egg weight', lineNo) : 0,
      bodyWeight: get('bodyWeight') ? parseNumber(get('bodyWeight'), 'body weight', lineNo) : 0,
      breed: get('breed'),
      birdType: get('birdType'),
      hatchery: get('hatchery'),
    };
    const key = `${row.pen.toLowerCase()}|${row.date}`;
    if (records.has(key)) throw new Error(`Duplicate daily row for ${row.pen} on ${row.date}.`);
    records.set(key, row);
    return row;
  });
}

export function matchHistoricalBatch(
  plan: Pick<HistoricalBatchPlan, 'pen' | 'receivedDate' | 'ageAtArrival' | 'breed'>,
  batches: Batch[]
): Batch | undefined {
  const penLower = plan.pen.trim().toLowerCase();
  const breedLower = plan.breed.trim().toLowerCase();
  return batches.find(
    (candidate) =>
      candidate.buildingName.trim().toLowerCase() === penLower &&
      candidate.receivedDate === plan.receivedDate &&
      candidate.ageAtArrival === plan.ageAtArrival &&
      (!breedLower || candidate.breed.trim().toLowerCase() === breedLower)
  );
}

export function groupHistoricalBatchPlans(
  rows: HistoricalSourceRow[],
  batches: Batch[] = []
): HistoricalBatchPlan[] {
  const grouped = new Map<string, HistoricalSourceRow[]>();
  rows.forEach((row) => {
    grouped.set(row.pen, [...(grouped.get(row.pen) ?? []), row]);
  });
  return Array.from(grouped, ([pen, groupRows]) => {
    const planBase = {
      pen,
      receivedDate: groupRows[0].receivedDate,
      ageAtArrival: groupRows.find((row) => row.ageAtArrival > 0)?.ageAtArrival ?? 0,
      breed: groupRows.find((row) => row.breed.trim())?.breed ?? '',
      rows: groupRows,
    };
    return {
      ...planBase,
      batch: matchHistoricalBatch(planBase, batches),
    };
  }).sort((a, b) => a.pen.localeCompare(b.pen, undefined, { numeric: true }));
}

export function computeHistoricalPenCrates(
  rows: Pick<HistoricalSourceRow, 'crates' | 'pieces'>[],
  eggsPerCrate = 30
): { totalEggs: number; wholeCrates: number; remainderPieces: number; isWholeCrates: boolean } {
  const crateSize = eggsPerCrate > 0 ? eggsPerCrate : 30;
  const totalEggs = rows.reduce(
    (sum, row) => sum + Math.round(row.crates * crateSize + row.pieces),
    0
  );
  const wholeCrates = Math.floor(totalEggs / crateSize);
  const remainderPieces = totalEggs % crateSize;
  return {
    totalEggs,
    wholeCrates,
    remainderPieces,
    isWholeCrates: remainderPieces === 0,
  };
}

export function findEggProductForPen(pen: string, products: Product[]): Product | undefined {
  const penLower = pen.trim().toLowerCase();
  const preferredName = `${penLower} (big egg)`;
  const preferred = products.find(
    (product) => isEggItem(product) && product.productName.trim().toLowerCase() === preferredName
  );
  if (preferred) return preferred;
  const penMatches = products.filter(
    (product) => isEggItem(product) && extractPenFromProductName(product.productName).toLowerCase() === penLower
  );
  return penMatches.length === 1 ? penMatches[0] : undefined;
}

export function buildHistoricalInvoiceIds(rows: Pick<HistoricalSourceRow, 'date'>[]): {
  firstDate: string;
  lastDate: string;
  purchaseInvoiceId: string;
  saleInvoiceId: string;
} {
  const dates = rows.map((row) => row.date).filter(Boolean).sort();
  const firstDate = dates[0] ?? '';
  const lastDate = dates[dates.length - 1] ?? firstDate;
  return {
    firstDate,
    lastDate,
    purchaseInvoiceId: `IMPORT-HIST-${firstDate}-LAYER-MASH`,
    saleInvoiceId: `IMPORT-HIST-${lastDate}-WALKIN-EGGS`,
  };
}

export function resolveUnitIdForBuilding(
  buildingName: string | undefined,
  structure: FarmUnit[] | undefined
): string | undefined {
  const clean = buildingName?.trim().toLowerCase();
  if (!clean || !structure?.length) return undefined;
  const matched = structure.find(
    (unit) =>
      unit.name.trim().toLowerCase() === clean ||
      unit.id.trim().toLowerCase() === clean ||
      (unit.legacyNames ?? []).some((legacy) => legacy.trim().toLowerCase() === clean)
  );
  return matched?.id;
}
