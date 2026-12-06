import {
  BridgeWorkerDto,
  CodingJobDto,
  CodingRunner,
  RegisteredProjectDto,
} from '../dto/bridge.dto';
import { DeleteRequest, GetRequest, PostRequest } from '../plugins/https';

export const APIGetBridgeProjects = () =>
  GetRequest<RegisteredProjectDto[]>('/bridge/projects');

export const APIAddBridgeProject = (payload: {
  name: string;
  rootPath: string;
  runner: CodingRunner;
  antigravityProjectId?: string;
}) => PostRequest<RegisteredProjectDto>('/bridge/projects', payload);

export const APIDeleteBridgeProject = (id: string) =>
  DeleteRequest<void>(`/bridge/projects/${id}`);

export const APIGetBridgeWorkers = () =>
  GetRequest<BridgeWorkerDto[]>('/bridge/workers');

export const APIMintWorkerToken = (label: string) =>
  PostRequest<{ workerId: string; label: string; workerToken: string }>(
    '/bridge/workers/token',
    { label },
  );

export const APIGetBridgeJobs = () =>
  GetRequest<CodingJobDto[]>('/bridge/jobs');

export const APICancelBridgeJob = (id: string) =>
  PostRequest<CodingJobDto>(`/bridge/jobs/${id}/cancel`);
