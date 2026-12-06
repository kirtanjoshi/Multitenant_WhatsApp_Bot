import {
  AdminUserDto,
  CreateUserResultDto,
  LinkCodeResultDto,
} from '../dto/identity.dto';
import { GetRequest, PostRequest } from '../plugins/https';

export const APIGetUsers = () =>
  GetRequest<AdminUserDto[]>('/admin/identity/users');

export const APIAddUser = (displayName: string) =>
  PostRequest<CreateUserResultDto>('/admin/identity/users', { displayName });

export const APICreateLinkCode = (userId: string) =>
  PostRequest<LinkCodeResultDto>(`/admin/identity/users/${userId}/link-codes`);
