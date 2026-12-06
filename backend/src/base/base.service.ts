import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { DeepPartial, ObjectLiteral, Repository } from 'typeorm';
import { UserContext } from '../core/context/user-context';

export interface UserOwned extends ObjectLiteral {
  id: string;
  userId: string;
}

/**
 * CRUD scoped to the calling user. Every query filters on userId, so another
 * user's id behaves exactly like a missing row (NotFound, no existence leak).
 */
export abstract class BaseService<T extends UserOwned> {
  constructor(
    protected readonly repository: Repository<T>,
    protected readonly userContext: UserContext,
  ) {}

  protected get userId(): string {
    const userId = this.userContext.getUserId();
    if (!userId) throw new UnauthorizedException();
    return userId;
  }

  async findAll(): Promise<T[]> {
    return this.repository.find({ where: { userId: this.userId } as never });
  }

  async findOne(id: string): Promise<T> {
    const entity = await this.repository.findOne({
      where: { id, userId: this.userId } as never,
    });
    if (!entity) throw new NotFoundException();
    return entity;
  }

  async create(data: DeepPartial<T>): Promise<T> {
    // userId is forced from context: a body-supplied userId is overwritten
    return this.repository.save(
      this.repository.create({ ...data, userId: this.userId }),
    );
  }

  async update(id: string, data: DeepPartial<T>): Promise<T> {
    // ownership columns are never updatable through the body
    const changes: Partial<T> = { ...data } as Partial<T>;
    delete changes.id;
    delete changes.userId;
    const { affected } = await this.repository.update(
      { id, userId: this.userId } as never,
      changes as never,
    );
    if (!affected) throw new NotFoundException();
    return this.findOne(id);
  }

  async remove(id: string): Promise<void> {
    const { affected } = await this.repository.delete({
      id,
      userId: this.userId,
    } as never);
    if (!affected) throw new NotFoundException();
  }
}
