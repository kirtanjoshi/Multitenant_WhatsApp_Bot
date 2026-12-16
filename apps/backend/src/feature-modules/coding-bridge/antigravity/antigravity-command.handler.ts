import { Injectable, NotFoundException } from '@nestjs/common';
import { InboundMessage } from '../../messaging/messaging.types';
import type { AntigravityCommand } from '../../routing/commands';
import {
  AntigravityBridgeService,
  ProjectWindowStatus,
} from './antigravity-bridge.service';

export interface AntigravitySelection {
  selectedProjectId: string | null;
  selectedConversationId: string | null;
}

export interface AntigravityCommandResult {
  reply: string;
  outcome: string;
  contextChange?: {
    selectedProjectId?: string | null;
    selectedConversationId?: string | null;
  };
}

function findMatchingProject(
  items: ProjectWindowStatus[],
  name: string,
): ProjectWindowStatus | undefined {
  const lower = name.toLowerCase();
  const exact = items.find((i) => i.project.name.toLowerCase() === lower);
  if (exact) return exact;
  const prefix = items.filter((i) =>
    i.project.name.toLowerCase().startsWith(lower),
  );
  return prefix.length === 1 ? prefix[0] : undefined;
}

@Injectable()
export class AntigravityCommandHandler {
  constructor(private readonly bridge: AntigravityBridgeService) {}

  async handleCommand(
    command: AntigravityCommand,
    message: InboundMessage,
    userId: string,
    selection: AntigravitySelection,
  ): Promise<AntigravityCommandResult> {
    try {
      switch (command.kind) {
        case 'ag_projects':
          return await this.listProjects(userId, selection.selectedProjectId);
        case 'ag_project':
          return await this.selectProject(userId, command.name);
        case 'ag_chats':
          return await this.listChats(userId, selection.selectedProjectId);
        case 'ag_chat':
          return await this.switchChat(
            userId,
            selection.selectedProjectId,
            command.selector,
          );
        case 'ag_new':
          return await this.startNewChat(
            userId,
            message,
            selection.selectedProjectId,
            command.prompt,
          );
        case 'ag_status':
          return await this.status(userId, selection.selectedProjectId);
        case 'ag_stop':
          return await this.stop(userId, selection.selectedProjectId);
        case 'ag_allow':
          return await this.resolveApproval(userId, command.code, 'allow');
        case 'ag_deny':
          return await this.resolveApproval(userId, command.code, 'deny');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Command failed.';
      return { reply: msg, outcome: 'error' };
    }
  }

  async tryQuickApproval(
    userId: string,
    text: string,
  ): Promise<AntigravityCommandResult | null> {
    const norm = text.trim().toLowerCase();
    const isAllow =
      norm === 'yes' ||
      norm === 'y' ||
      norm === 'ok' ||
      norm === 'allow' ||
      norm === 'approve' ||
      norm === '👍';
    const isDeny =
      norm === 'no' ||
      norm === 'n' ||
      norm === 'deny' ||
      norm === 'reject' ||
      norm === '👎';
    if (!isAllow && !isDeny) return null;
    if (!this.bridge.hasPendingApproval(userId)) return null;
    return this.resolveApproval(userId, undefined, isAllow ? 'allow' : 'deny');
  }

  async handlePrompt(
    userId: string,
    chatId: string,
    projectId: string,
    prompt: string,
    meta?: {
      inboundMessageId?: string;
      correlationId?: string;
      conversationId?: string | null;
    },
  ): Promise<AntigravityCommandResult> {
    try {
      const job = await this.bridge.submitPrompt({
        userId,
        chatId,
        projectId,
        prompt,
        newChat: false,
        inboundMessageId: meta?.inboundMessageId,
        correlationId: meta?.correlationId,
        conversationId: meta?.conversationId,
      });
      return {
        reply: `🚀 Sent to *${job.projectName}* (job *${job.id.slice(0, 8)}*). I'll reply here when it finishes.`,
        outcome: 'submitted',
      };
    } catch (err) {
      if (
        err instanceof NotFoundException &&
        err.message === 'Project not found'
      ) {
        return {
          reply:
            'Your previously selected project no longer exists. Use /projects and /project <name> to select one.',
          outcome: 'project_missing',
          contextChange: {
            selectedProjectId: null,
            selectedConversationId: null,
          },
        };
      }
      const msg = err instanceof Error ? err.message : 'Failed to send prompt.';
      return { reply: msg, outcome: 'error' };
    }
  }

  private async listProjects(
    userId: string,
    selectedProjectId: string | null,
  ): Promise<AntigravityCommandResult> {
    const items = await this.bridge.listProjectsWithWindows(userId);
    if (items.length === 0) {
      return {
        reply:
          'No projects registered yet. Register a project in the dashboard first.',
        outcome: 'empty',
      };
    }
    const lines = items.map((item) => {
      const state = item.online ? '🟢 online' : '⚪ offline';
      const selected =
        item.project.id === selectedProjectId ? ' [selected]' : '';
      const jobTag = item.activeJob ? ` (${item.activeJob.status})` : '';
      return `- *${item.project.name}* (${state})${selected}${jobTag}`;
    });
    return {
      reply: `Projects:\n${lines.join('\n')}\n\nUse /project <name> to select one.`,
      outcome: 'replied',
    };
  }

  private async selectProject(
    userId: string,
    name: string,
  ): Promise<AntigravityCommandResult> {
    if (!name) {
      return {
        reply:
          'Usage: /project <name> (send /projects to see available projects).',
        outcome: 'usage',
      };
    }
    const items = await this.bridge.listProjectsWithWindows(userId);
    const match = findMatchingProject(items, name);
    if (!match) {
      const names = items.map((i) => i.project.name).join(', ') || '(none)';
      return {
        reply: `Project "${name}" not found. Registered projects: ${names}`,
        outcome: 'not_found',
      };
    }
    const status = match.online
      ? `IDE window online (${match.window?.title ?? 'connected'})`
      : 'IDE window currently offline';
    return {
      reply: `Selected *${match.project.name}* (${status}). Send any message to prompt it, or /chats to list chats.`,
      outcome: 'selected_project',
      contextChange: {
        selectedProjectId: match.project.id,
        selectedConversationId: null,
      },
    };
  }

  private async listChats(
    userId: string,
    projectId: string | null,
  ): Promise<AntigravityCommandResult> {
    if (!projectId) {
      return {
        reply: 'Select a project first with /project <name>.',
        outcome: 'no_project',
      };
    }
    const chats = await this.bridge.listChats(userId, projectId);
    if (chats.length === 0) {
      return { reply: 'No chats found in the IDE sidebar.', outcome: 'empty' };
    }
    const lines = chats.map(
      (c) => `${c.index}. ${c.title}${c.active ? ' (active)' : ''}`,
    );
    return {
      reply: `IDE chats:\n${lines.join('\n')}\n\nUse /chat <number or title> to switch.`,
      outcome: 'replied',
    };
  }

  private async switchChat(
    userId: string,
    projectId: string | null,
    selector: string,
  ): Promise<AntigravityCommandResult> {
    if (!projectId) {
      return {
        reply: 'Select a project first with /project <name>.',
        outcome: 'no_project',
      };
    }
    if (!selector) {
      return {
        reply: 'Usage: /chat <number or title> (use /chats to list).',
        outcome: 'usage',
      };
    }
    const res = await this.bridge.switchChat(userId, projectId, selector);
    if (!res.ok) {
      return {
        reply: res.reason ?? `Could not switch to chat "${selector}".`,
        outcome: 'not_found',
      };
    }
    const title = res.title ?? selector;
    return {
      reply: `Switched to chat: *${title}*`,
      outcome: 'switched_chat',
      contextChange: { selectedConversationId: title },
    };
  }

  private async startNewChat(
    userId: string,
    message: InboundMessage,
    projectId: string | null,
    prompt: string,
  ): Promise<AntigravityCommandResult> {
    if (!projectId) {
      return {
        reply: 'Select a project first with /project <name>.',
        outcome: 'no_project',
      };
    }
    if (!prompt) {
      return { reply: 'Usage: /new <prompt>', outcome: 'usage' };
    }
    const job = await this.bridge.submitPrompt({
      userId,
      chatId: message.chatId,
      projectId,
      prompt,
      newChat: true,
      inboundMessageId: message.providerMessageId,
      correlationId: message.providerMessageId.slice(0, 100),
    });
    return {
      reply: `🚀 Started new chat on *${job.projectName}* (job *${job.id.slice(0, 8)}*). I'll reply here when it finishes.`,
      outcome: 'submitted',
      contextChange: { selectedConversationId: null },
    };
  }

  private async status(
    userId: string,
    projectId: string | null,
  ): Promise<AntigravityCommandResult> {
    const s = await this.bridge.getStatus(userId, projectId ?? undefined);
    const parts: string[] = [
      `Project: *${s.project?.name ?? 'none'}*`,
      s.ide
        ? `IDE: ${s.ide.online ? 'online' : 'offline'}${s.ide.isGenerating ? ' (generating)' : ''}${s.ide.backgroundStatus ? ` — ${s.ide.backgroundStatus}` : ''}`
        : 'IDE: offline / no window matched',
    ];
    if (s.activeJob) {
      parts.push(
        `Active job: *${s.activeJob.id.slice(0, 8)}* (${s.activeJob.status})`,
      );
    }
    if (s.pendingApproval) {
      parts.push(
        `Pending approval *${s.pendingApproval.code}* (${s.pendingApproval.toolName}): /allow ${s.pendingApproval.code} or /deny ${s.pendingApproval.code}`,
      );
    }
    if (s.ide && s.ide.pendingPrompts.length > 0) {
      parts.push(
        `IDE prompt open (${s.ide.pendingPrompts.length}): reply /allow or /deny`,
      );
    }
    return { reply: parts.join('\n'), outcome: 'replied' };
  }

  private async stop(
    userId: string,
    projectId: string | null,
  ): Promise<AntigravityCommandResult> {
    const res = await this.bridge.stopActive(userId, projectId ?? undefined);
    if (!res.stoppedJob && res.ideOutcome === 'not_running') {
      return { reply: 'No active generation is running.', outcome: 'idle' };
    }
    if (!res.stoppedJob && res.ideOutcome === 'offline') {
      return {
        reply: 'No active remote job and IDE window is offline.',
        outcome: 'offline',
      };
    }
    const jobNote = res.stoppedJob
      ? `Cancelled job *${res.stoppedJob.id.slice(0, 8)}*`
      : 'Stop signal sent';
    return {
      reply: `🛑 ${jobNote} (IDE: ${res.ideOutcome}).`,
      outcome: 'stopped',
    };
  }

  private async resolveApproval(
    userId: string,
    code: string | undefined,
    decision: 'allow' | 'deny',
  ): Promise<AntigravityCommandResult> {
    const res = await this.bridge.resolveApproval(userId, code, decision);
    const icon = decision === 'allow' ? '✅' : '🛑';
    const verb = decision === 'allow' ? 'Allowed' : 'Denied';
    const detail =
      res.mode === 'hook'
        ? `${res.code} (${res.toolName})`
        : `IDE prompt${res.clickedText ? ` (${res.clickedText})` : ''}`;
    return { reply: `${icon} ${verb} ${detail}.`, outcome: decision };
  }
}
