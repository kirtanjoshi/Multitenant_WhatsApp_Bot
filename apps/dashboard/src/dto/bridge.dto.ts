export type CodingRunner = 'antigravity' | 'claude';

export interface RegisteredProjectDto {
  id: string;
  name: string;
  rootPath: string;
  runner: CodingRunner;
  antigravityProjectId?: string;
  enabled: boolean;
  createdAt: string;
}

export interface BridgeWorkerDto {
  workerId: string;
  label: string;
  online: boolean;
  lastHeartbeatAt: string | null;
  activeJobId: string | null;
}

export interface CodingJobDto {
  id: string;
  projectName: string;
  runner: CodingRunner;
  prompt: string;
  status:
    | 'queued'
    | 'running'
    | 'awaiting_approval'
    | 'completed'
    | 'failed'
    | 'cancelled'
    | 'unknown';
  summary: string | null;
  createdAt: string;
}
