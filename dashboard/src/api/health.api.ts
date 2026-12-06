import { GetRequest } from '../plugins/https';

export interface HealthDto {
  status: string;
}

export const APIGetHealth = () => GetRequest<HealthDto>('/health');
