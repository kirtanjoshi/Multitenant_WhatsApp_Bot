import { FindOperator } from 'typeorm';

type Row = Record<string, unknown>;

function matches(value: unknown, expected: unknown): boolean {
  if (!(expected instanceof FindOperator)) return value === expected;
  if (expected.type === 'isNull') return value == null;
  if (expected.type === 'moreThan') return (value as Date) > expected.value;
  throw new Error(`unsupported operator ${expected.type}`);
}

const rowMatches = (row: Row, where: Row) =>
  Object.entries(where).every(([key, expected]) => matches(row[key], expected));

/** Minimal in-memory stand-in for a TypeORM repository (test use only). */
export class FakeRepository<T extends Row> {
  rows: T[] = [];
  private nextId = 1;

  create(data: Partial<T>): T {
    return { ...data } as T;
  }

  async save(entity: T): Promise<T> {
    const saved = entity.id
      ? this.rows.find((row) => row.id === entity.id)
      : undefined;
    if (saved) return Object.assign(saved, entity);
    const row = { id: `id-${this.nextId++}`, ...entity };
    this.rows.push(row);
    return row;
  }

  async find(options: { where: Row }): Promise<T[]> {
    return this.rows.filter((row) => rowMatches(row, options.where));
  }

  async findOne(options: { where: Row }): Promise<T | null> {
    return (await this.find(options))[0] ?? null;
  }

  async update(where: Row, data: Row) {
    const hits = this.rows.filter((row) => rowMatches(row, where));
    hits.forEach((row) => Object.assign(row, data));
    return { affected: hits.length };
  }

  async delete(where: Row) {
    const before = this.rows.length;
    this.rows = this.rows.filter((row) => !rowMatches(row, where));
    return { affected: before - this.rows.length };
  }
}
