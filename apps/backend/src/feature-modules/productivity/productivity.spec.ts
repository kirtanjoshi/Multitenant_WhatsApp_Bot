import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as http from 'node:http';
import { AddressInfo } from 'node:net';
import { AuditService } from '../automation/audit/audit.service';
import { IntegrationService } from '../integration/integration.service';
import { ApprovalService } from './approval.service';
import { CredentialLeaseService } from './credential-lease.service';
import { McpGatewayService } from './mcp-gateway.service';
import { PolicyService } from './policy.service';
import { ScheduleService } from './schedule.service';

describe('Productivity MVP (Sprint 3 / M2)', () => {
  const auditMock = {
    record: jest.fn(async () => undefined),
  } as unknown as AuditService;

  describe('PolicyService (WHATSAPP-20 / MCP-03)', () => {
    const policy = new PolicyService();

    it('blocks SSRF private/loopback/metadata endpoints and non-HTTP schemes', () => {
      expect(() => policy.assertSafeEndpoint('http://127.0.0.1:8080/mcp')).toThrow(
        ForbiddenException,
      );
      expect(() => policy.assertSafeEndpoint('http://localhost:3000/mcp')).toThrow(
        ForbiddenException,
      );
      expect(() =>
        policy.assertSafeEndpoint('http://169.254.169.254/latest/meta-data'),
      ).toThrow(ForbiddenException);
      expect(() => policy.assertSafeEndpoint('http://10.0.0.5/mcp')).toThrow(
        ForbiddenException,
      );
      expect(() => policy.assertSafeEndpoint('file:///etc/passwd')).toThrow(
        ForbiddenException,
      );
      expect(
        policy.assertSafeEndpoint('https://nextforgeapi.nxin.tech/mcp').hostname,
      ).toBe('nextforgeapi.nxin.tech');
    });

    it('enforces namespacing, allowlist, argument schema, and approval on writes', () => {
      const id = 'int-1';
      expect(() =>
        policy.validateToolCall({
          integrationId: id,
          allowedTools: ['int-1.list_issues'],
          namespacedTool: 'other.list_issues',
          args: {},
          riskTier: 'read',
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        policy.validateToolCall({
          integrationId: id,
          allowedTools: ['int-1.list_issues'],
          namespacedTool: 'int-1.create_issue',
          args: {},
          riskTier: 'write',
        }),
      ).toThrow(ForbiddenException);

      expect(() =>
        policy.validateToolCall({
          integrationId: id,
          allowedTools: ['int-1.list_issues'],
          namespacedTool: 'int-1.list_issues',
          args: {},
          schema: { required: ['project'], properties: { project: { type: 'string' } } },
          riskTier: 'read',
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        policy.validateToolCall({
          integrationId: id,
          allowedTools: ['int-1.create_issue'],
          namespacedTool: 'int-1.create_issue',
          args: { title: 'Bug' },
          riskTier: 'write',
          hasValidApproval: false,
        }),
      ).toThrow(ForbiddenException);

      expect(
        policy.validateToolCall({
          integrationId: id,
          allowedTools: ['int-1.create_issue'],
          namespacedTool: 'int-1.create_issue',
          args: { title: 'Bug' },
          riskTier: 'write',
          hasValidApproval: true,
        }),
      ).toEqual({
        allowed: true,
        rawToolName: 'create_issue',
        riskTier: 'write',
      });
    });
  });

  describe('CredentialLeaseService (AT-12)', () => {
    it('isolates leases by user, never returns refresh tokens, and revokes cleanly', async () => {
      const integrations = {
        isOwnedBy: jest.fn(async (id: string, userId: string) => id === 'i1' && userId === 'alice'),
        getCredentials: jest.fn(async () => ({
          accessToken: 'short-access-token',
          refreshToken: 'top-secret-refresh-token',
          endpoint: 'https://nextforgeapi.nxin.tech/mcp',
        })),
      } as unknown as IntegrationService;

      const leases = new CredentialLeaseService(integrations);
      await expect(leases.issueLease('bob', 'i1')).rejects.toThrow(
        NotFoundException,
      );

      const issued = await leases.issueLease('alice', 'i1', 300);
      expect(issued.accessToken).toBe('short-access-token');
      expect(JSON.stringify(issued)).not.toContain('top-secret-refresh-token');

      expect(() => leases.verifyLease(issued.leaseId, 'bob', 'i1')).toThrow(
        ForbiddenException,
      );
      expect(leases.verifyLease(issued.leaseId, 'alice', 'i1').userId).toBe(
        'alice',
      );

      await leases.onIntegrationRevoked('i1', 'alice');
      expect(() => leases.verifyLease(issued.leaseId, 'alice', 'i1')).toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('ApprovalService (WHATSAPP-21 / FR-04 / AT-14)', () => {
    it('enforces single-use, payload digest binding, user scope, and revocation', async () => {
      const approvals = new ApprovalService(auditMock);
      const created = await approvals.create({
        userId: 'alice',
        correlationId: 'c1',
        integrationId: 'i1',
        action: 'i1.create_issue',
        preview: 'Create issue: Fix bug',
        payload: { title: 'Fix bug', project: 'WHATSAPP' },
      });

      // Foreign user cannot consume
      await expect(
        approvals.consume({
          userId: 'bob',
          correlationId: 'c2',
          code: created.code,
          payload: { title: 'Fix bug', project: 'WHATSAPP' },
        }),
      ).rejects.toThrow(NotFoundException);

      // Tampered payload rejected
      await expect(
        approvals.consume({
          userId: 'alice',
          correlationId: 'c3',
          code: created.code,
          payload: { title: 'Delete DB', project: 'WHATSAPP' },
        }),
      ).rejects.toThrow(BadRequestException);

      // Valid consume succeeds once (key-order independent)
      const consumed = await approvals.consume({
        userId: 'alice',
        correlationId: 'c4',
        code: created.code,
        payload: { project: 'WHATSAPP', title: 'Fix bug' },
      });
      expect(consumed.executionToken).toMatch(/^exec_/);

      // Replay rejected
      await expect(
        approvals.consume({
          userId: 'alice',
          correlationId: 'c5',
          code: created.code,
          payload: { title: 'Fix bug', project: 'WHATSAPP' },
        }),
      ).rejects.toThrow(ForbiddenException);

      // Execution token works once for matching payload only
      expect(
        approvals.verifyExecutionToken(
          consumed.executionToken,
          'alice',
          'i1',
          'i1.create_issue',
          { title: 'Fix bug', project: 'WHATSAPP' },
        ),
      ).toBe(true);
      expect(
        approvals.verifyExecutionToken(
          consumed.executionToken,
          'alice',
          'i1',
          'i1.create_issue',
          { title: 'Fix bug', project: 'WHATSAPP' },
        ),
      ).toBe(false);
    });
  });

  describe('McpGatewayService (WHATSAPP-19 / MCP-01..05)', () => {
    let server: http.Server;
    let endpoint: string;

    beforeAll(async () => {
      server = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            id: number;
            method: string;
            params?: { name?: string; arguments?: Record<string, unknown> };
          };
          res.writeHead(200, { 'Content-Type': 'application/json' });
          if (body.method === 'tools/list') {
            res.end(
              JSON.stringify({
                jsonrpc: '2.0',
                id: body.id,
                result: {
                  tools: [
                    { name: 'list_issues', description: 'List\n\u0000issues' },
                    { name: 'create_issue', description: 'Create issue' },
                  ],
                },
              }),
            );
            return;
          }
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id,
              result: {
                called: body.params?.name,
                args: body.params?.arguments,
              },
            }),
          );
        });
      });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
      const addr = server.address() as AddressInfo;
      endpoint = `http://127.0.0.1:${addr.port}/mcp`;
    });

    afterAll(async () => {
      await new Promise<void>((r) => server.close(() => r()));
    });

    it('discovers namespaced tools, runs allowed reads, and blocks unapproved writes', async () => {
      const integrations = {
        isOwnedBy: jest.fn(async (id: string, userId: string) => id === 'nf1' && userId === 'alice'),
        findActiveForUser: jest.fn(async (id: string, userId: string) =>
          id === 'nf1' && userId === 'alice'
            ? {
                id: 'nf1',
                userId: 'alice',
                allowedTools: ['nf1.list_issues', 'nf1.create_issue'],
              }
            : null,
        ),
        getCredentials: jest.fn(async () => ({
          endpoint,
          bearerToken: 'nf-token',
        })),
      } as unknown as IntegrationService;

      const approvals = new ApprovalService(auditMock);
      const gateway = new McpGatewayService(
        integrations,
        new PolicyService(),
        approvals,
        auditMock,
      );

      const tools = await gateway.discoverTools('alice', 'nf1', true);
      expect(tools.map((t) => t.namespacedId)).toEqual([
        'nf1.list_issues',
        'nf1.create_issue',
      ]);
      expect(tools[0].description).toBe('List issues');
      expect(tools[0].riskTier).toBe('read');
      expect(tools[1].riskTier).toBe('write');

      // Read call works without approval
      const readRes = await gateway.invokeTool({
        userId: 'alice',
        correlationId: 'c1',
        integrationId: 'nf1',
        namespacedTool: 'nf1.list_issues',
        args: { project: 'WHATSAPP' },
        allowLoopback: true,
      });
      expect(readRes).toEqual({
        called: 'list_issues',
        args: { project: 'WHATSAPP' },
      });

      // Write call without approval is blocked (AT-14)
      await expect(
        gateway.invokeTool({
          userId: 'alice',
          correlationId: 'c2',
          integrationId: 'nf1',
          namespacedTool: 'nf1.create_issue',
          args: { title: 'Test' },
          allowLoopback: true,
        }),
      ).rejects.toThrow(ForbiddenException);

      // Write call with valid consumed approval succeeds
      const approval = await approvals.create({
        userId: 'alice',
        correlationId: 'c3',
        integrationId: 'nf1',
        action: 'nf1.create_issue',
        preview: 'Create Test',
        payload: { title: 'Test' },
      });
      const { executionToken } = await approvals.consume({
        userId: 'alice',
        correlationId: 'c4',
        code: approval.code,
        payload: { title: 'Test' },
      });
      const writeRes = await gateway.invokeTool({
        userId: 'alice',
        correlationId: 'c5',
        integrationId: 'nf1',
        namespacedTool: 'nf1.create_issue',
        args: { title: 'Test' },
        executionToken,
        allowLoopback: true,
      });
      expect(writeRes).toEqual({
        called: 'create_issue',
        args: { title: 'Test' },
      });
    });
  });

  describe('ScheduleService (WHATSAPP-24 / FR-08)', () => {
    it('claims due schedules once and isolates schedules per user', () => {
      const schedules = new ScheduleService();
      const now = Date.now();
      schedules.create({
        userId: 'alice',
        chatId: 'alice@lid',
        integrationId: 'nf1',
        action: 'nf1.list_sprints',
        intervalMinutes: 60,
        nextRunAt: now - 1000,
      });

      expect(schedules.listForUser('bob')).toEqual([]);
      expect(schedules.claimDue(now)).toHaveLength(1);
      expect(schedules.claimDue(now)).toHaveLength(0);
    });
  });
});
