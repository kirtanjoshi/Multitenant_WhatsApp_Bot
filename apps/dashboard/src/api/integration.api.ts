import {
  CreateIntegrationPayload,
  DiscoveredToolDto,
  IntegrationDto,
  UpdateIntegrationPayload,
} from '../dto/integration.dto';
import {
  DeleteRequest,
  GetRequest,
  PatchRequest,
  PostRequest,
} from '../plugins/https';

export const APIGetIntegrations = () =>
  GetRequest<IntegrationDto[]>('/integrations');

export const APIAddIntegration = (payload: CreateIntegrationPayload) =>
  PostRequest<IntegrationDto>('/integrations', payload);

export const APIUpdateIntegration = (
  id: string,
  payload: UpdateIntegrationPayload,
) => PatchRequest<IntegrationDto>(`/integrations/${id}`, payload);

export const APIDeleteIntegration = (id: string) =>
  DeleteRequest<void>(`/integrations/${id}`);

export const APIDiscoverMcpTools = (id: string) =>
  PostRequest<DiscoveredToolDto[]>(`/integrations/${id}/discover`);
