export type BridgeJobStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'unknown';

export type BridgeApprovalStatus = 'pending' | 'allowed' | 'denied' | 'expired';

export interface AntigravityWindow {
  id: string;
  port: number;
  wsUrl: string;
  pageUrl: string;
  title: string;
  workspacePath: string | null;
  isExtensionView: boolean;
}

export interface IdeConversationSummary {
  index: number;
  title: string;
  active: boolean;
}

export interface VisibleApprovalPrompt {
  promptType: 'approval' | 'question' | 'choice';
  questionText: string;
  commandPreview: string | null;
  options: Array<{ text: string; aria: string }>;
}

export interface IdeStatus {
  online: boolean;
  windowTitle: string;
  isGenerating: boolean;
  hasActiveBackgroundTasks: boolean;
  backgroundStatus: string | null;
  pendingPrompts: VisibleApprovalPrompt[];
}

export interface HookCommonPayload {
  hookEventName?: string;
  conversationId?: string;
  workspacePaths?: string[];
  cwd?: string;
  transcriptPath?: string;
  artifactDirectoryPath?: string;
  modelName?: string;
  lastUserInput?: string;
}

export interface PreInvocationHookPayload extends HookCommonPayload {
  invocationNum?: number;
  initialNumSteps?: number;
}

export interface PreToolUseHookPayload extends HookCommonPayload {
  stepIdx?: number;
  toolCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
}

export interface StopHookPayload extends HookCommonPayload {
  executionNum?: number;
  terminationReason?: string;
  error?: string;
  fullyIdle?: boolean;
  continuationActive?: boolean;
}

export interface HookDecisionResponse {
  decision?: 'allow' | 'deny' | 'ask' | 'force_ask';
  reason?: string;
}
