export interface AdminUserDto {
  id: string;
  displayName: string;
  status: string;
  senderIds: string[];
  createdAt: string;
}

export interface CreateUserResultDto {
  userId: string;
  linkCode: string;
  expiresAt: string;
}

export interface LinkCodeResultDto {
  linkCode: string;
  expiresAt: string;
}
