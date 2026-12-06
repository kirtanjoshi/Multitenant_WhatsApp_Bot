import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { UserContext } from '../core/context/user-context';
import { FakeRepository } from '../feature-modules/identity/fake-repository';
import { BaseService } from './base.service';

type Note = { id: string; userId: string; text: string };
class NoteService extends BaseService<Note> {}

const context = new UserContext();
const repo = new FakeRepository<Note>();
const notes = new NoteService(repo as never, context);
const asUser = <T>(userId: string, fn: () => Promise<T>) =>
  new Promise<T>((resolve, reject) =>
    context.run({ userId }, () => fn().then(resolve, reject)),
  );

describe('BaseService', () => {
  let noteId: string;
  beforeAll(async () => {
    noteId = (await asUser('A', () => notes.create({ text: 'mine' }))).id;
  });

  it('owner can read, update and list', async () => {
    expect((await asUser('A', () => notes.findOne(noteId))).text).toBe('mine');
    await asUser('A', () => notes.update(noteId, { text: 'edited' }));
    expect(await asUser('A', () => notes.findAll())).toHaveLength(1);
  });

  it('a foreign id behaves as not found for every operation', async () => {
    await expect(
      asUser('B', () => notes.findOne(noteId)),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      asUser('B', () => notes.update(noteId, { text: 'x' })),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      asUser('B', () => notes.remove(noteId)),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(await asUser('B', () => notes.findAll())).toHaveLength(0);
    expect(repo.rows[0].text).toBe('edited');
  });

  it('ignores a body-supplied userId on create', async () => {
    const created = await asUser('B', () =>
      notes.create({ text: 't', userId: 'A' }),
    );
    expect(created.userId).toBe('B');
  });

  it('rejects calls without a user context', async () => {
    await expect(notes.findAll()).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
