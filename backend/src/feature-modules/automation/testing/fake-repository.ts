import { Repository } from 'typeorm';

/** Minimal in-memory stand-in for the TypeORM calls the automation services use. */
export function fakeRepository<T extends { id?: string }>(
  uniqueKey?: keyof T,
): Repository<T> & { rows: T[] } {
  const rows: T[] = [];
  let seq = 0;
  const find = (where: Partial<T>) =>
    rows.find((r) =>
      Object.entries(where).every(([k, v]) => r[k as keyof T] === v),
    ) ?? null;
  const repo = {
    rows,
    create: (data: Partial<T>) => ({ ...data }) as T,
    save: async (entity: T) => {
      if (!entity.id) {
        if (uniqueKey && rows.some((r) => r[uniqueKey] === entity[uniqueKey])) {
          throw Object.assign(new Error('duplicate'), { code: '23505' });
        }
        entity.id = `id-${++seq}`;
        rows.push(entity);
      }
      return entity;
    },
    findOneBy: async (where: Partial<T>) => find(where),
    findOneByOrFail: async (where: Partial<T>) => {
      const row = find(where);
      if (!row) throw new Error('not found');
      return row;
    },
  };
  return repo as unknown as Repository<T> & { rows: T[] };
}
