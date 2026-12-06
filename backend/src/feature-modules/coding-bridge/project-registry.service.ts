import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';

export type CodingRunner = 'antigravity' | 'claude';

export interface RegisteredProject {
  id: string;
  userId: string;
  name: string;
  rootPath: string;
  runner: CodingRunner;
  antigravityProjectId?: string;
  enabled: boolean;
  createdAt: string;
}

/**
 * Per-user project registry with strict path allowlist and traversal rejection (WHATSAPP-26).
 */
@Injectable()
export class ProjectRegistryService {
  private readonly projects = new Map<string, RegisteredProject>();

  register(input: {
    userId: string;
    name: string;
    rootPath: string;
    runner?: CodingRunner;
    antigravityProjectId?: string;
  }): RegisteredProject {
    const name = input.name?.trim();
    if (!name || name.length > 80) {
      throw new BadRequestException('Project name must be 1-80 characters');
    }
    const normalizedRoot = this.validateAbsolutePath(input.rootPath);
    for (const existing of this.projects.values()) {
      if (
        existing.userId === input.userId &&
        existing.name.toLowerCase() === name.toLowerCase()
      ) {
        throw new ConflictException('Project name already registered');
      }
    }
    const project: RegisteredProject = {
      id: randomUUID(),
      userId: input.userId,
      name,
      rootPath: normalizedRoot,
      runner: input.runner ?? 'antigravity',
      antigravityProjectId: input.antigravityProjectId?.trim() || undefined,
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    this.projects.set(project.id, project);
    return project;
  }

  listForUser(userId: string): RegisteredProject[] {
    return [...this.projects.values()].filter((p) => p.userId === userId);
  }

  getForUser(userId: string, projectId: string): RegisteredProject {
    const found = this.projects.get(projectId);
    if (!found || found.userId !== userId) {
      throw new NotFoundException('Project not found');
    }
    return found;
  }

  remove(userId: string, projectId: string): void {
    const found = this.getForUser(userId, projectId);
    this.projects.delete(found.id);
  }

  /** Resolves an optional subdirectory strictly within the registered project root. */
  resolveSafeWorkingDir(
    userId: string,
    projectId: string,
    subPath?: string,
  ): { project: RegisteredProject; workingDir: string } {
    const project = this.getForUser(userId, projectId);
    if (!project.enabled) {
      throw new BadRequestException('Project is disabled');
    }
    if (!subPath) {
      return { project, workingDir: project.rootPath };
    }
    if (subPath.includes('\0') || path.isAbsolute(subPath)) {
      throw new BadRequestException('Invalid subPath');
    }
    const resolved = path.resolve(project.rootPath, subPath);
    const rel = path.relative(project.rootPath, resolved);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new BadRequestException('Path traversal outside project root');
    }
    return { project, workingDir: resolved };
  }

  private validateAbsolutePath(rawPath: string): string {
    if (!rawPath || typeof rawPath !== 'string' || rawPath.includes('\0')) {
      throw new BadRequestException('Invalid project root path');
    }
    const trimmed = rawPath.trim();
    const isAbs =
      path.isAbsolute(trimmed) || /^[a-zA-Z]:[\\/]/.test(trimmed);
    if (!isAbs) {
      throw new BadRequestException('Project rootPath must be an absolute path');
    }
    const segments = trimmed.split(/[\\/]+/);
    if (segments.includes('..')) {
      throw new BadRequestException('Path traversal (..) is not allowed');
    }
    return path.normalize(trimmed);
  }
}
