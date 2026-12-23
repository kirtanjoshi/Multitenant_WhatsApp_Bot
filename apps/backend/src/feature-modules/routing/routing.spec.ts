import { JobHandlerRegistry, JobQueue } from '../../common/queue/job-queue';
import { ZenithClient } from '../../integrations/zenith/zenith.client';
import { AuditEvent } from '../automation/audit/audit-event.entity';
import { AuditService } from '../automation/audit/audit.service';
import { OutboundMessage } from '../automation/outbound/outbound-message.entity';
import { OutboundMessageService } from '../automation/outbound/outbound-message.service';
import { fakeRepository } from '../automation/testing/fake-repository';
import { FakeRepository } from '../identity/fake-repository';
import { IdentityService } from '../identity/identity.service';
import { InboundMessage } from '../messaging/messaging.types';
import { InMemoryAttemptLimiter } from './attempt-limiter';
import { Replies } from './commands';
import { ConversationContextService } from './conversation-context.service';
import { InboundRouter } from './inbound-router.service';
import { IntentInterpreter, parseSuggestedCommand } from './intent-interpreter';
import { LINK_LIMITS, LinkFlowService } from './link-flow.service';
import { IntegrationSummary } from './routing.types';

function setup(integrationsByUser: Record<string, IntegrationSummary[]> = {}) {
  const identityRepos = {
    users: new FakeRepository(),
    identities: new FakeRepository(),
    codes: new FakeRepository(),
  };
  const identity = new IdentityService(
    identityRepos.users as never,
    identityRepos.identities as never,
    identityRepos.codes as never,
  );
  const outboundRepo = fakeRepository<OutboundMessage>('idempotencyKey');
  const queue = { add: jest.fn(async () => undefined) };
  const outbound = new OutboundMessageService(
    outboundRepo,
    queue as unknown as JobQueue,
    new JobHandlerRegistry(),
    { sendText: jest.fn() },
  );
  const auditRepo = fakeRepository<AuditEvent>();
  const audit = new AuditService(auditRepo);
  const contexts = new ConversationContextService(
    new FakeRepository() as never,
  );
  const zenith = { transformText: jest.fn() };
  const linkFlow = new LinkFlowService(
    identity,
    outbound,
    audit,
    new InMemoryAttemptLimiter(),
  );
  const router = new InboundRouter(
    contexts,
    { listActiveForUser: async (id) => integrationsByUser[id] ?? [] },
    new IntentInterpreter(zenith as unknown as ZenithClient),
    outbound,
    audit,
    linkFlow,
  );
  const replies = () => outboundRepo.rows.map((row) => row.text);
  const outcomes = () => auditRepo.rows.map((row) => row.outcome);
  return {
    identity,
    identityRepos,
    router,
    contexts,
    zenith,
    queue,
    outboundRepo,
    auditRepo,
    replies,
    outcomes,
  };
}

let seq = 0;
const msg = (
  text: string,
  chatId = '111@lid',
  provider = 'waha',
): InboundMessage => ({
  provider,
  providerMessageId: `false_${chatId}_${++seq}`,
  chatId,
  senderId: chatId,
  text,
  timestamp: Date.now(),
});
const telegramMsg = (text: string, chatId = 'telegram:42') =>
  msg(text, chatId, 'telegram');

describe('link flow (unknown senders)', () => {
  it('links on a valid code and replies once via the outbound queue', async () => {
    const t = setup();
    const user = await t.identity.createUser('Ann');
    const { code } = await t.identity.createLinkCode(user.id);
    await t.router.handleLinkAttempt(msg(`link ${code}`));
    expect(t.identityRepos.identities.rows).toHaveLength(1);
    expect(t.replies()).toEqual([Replies.linked]);
    expect(t.outcomes()).toEqual(['linked']);
    expect(JSON.stringify(t.auditRepo.rows)).not.toContain(code);
  });

  it('stays silent on a wrong code and rate-limits the sender', async () => {
    const t = setup();
    const user = await t.identity.createUser('Ann');
    const { code } = await t.identity.createLinkCode(user.id);
    for (let i = 0; i < LINK_LIMITS.perSender.max; i++) {
      await t.router.handleLinkAttempt(msg('link WRONG23456'));
    }
    // even the right code is refused while blocked
    await t.router.handleLinkAttempt(msg(`link ${code}`));
    expect(t.replies()).toEqual([]);
    expect(t.identityRepos.identities.rows).toHaveLength(0);
    expect(t.outcomes().slice(-2)).toEqual(['invalid_code', 'rate_limited']);
    expect(JSON.stringify(t.auditRepo.rows)).not.toContain('WRONG23456');
    // another sender is unaffected
    await t.router.handleLinkAttempt(msg(`link ${code}`, '222@lid'));
    expect(t.replies()).toEqual([Replies.linked]);
  });

  it('ignores any non-link text without auditing or replying', async () => {
    const t = setup();
    await t.router.handleLinkAttempt(msg('hello there'));
    await t.router.handleLinkAttempt(msg('link ABC'));
    expect(t.replies()).toEqual([]);
    expect(t.auditRepo.rows).toHaveLength(0);
  });
});

describe('InboundRouter', () => {
  const alpha = { id: 'i-a', friendlyName: 'Alpha', type: 'mcp' };
  const beta = { id: 'i-b', friendlyName: 'Beta', type: 'gmail' };

  it('answers deterministic commands without calling Zenith and audits only the action', async () => {
    const t = setup({ u1: [alpha] });
    await t.router.handle(msg('help'), { id: 'u1' });
    await t.router.handle(msg('Integrations'), { id: 'u1' });
    expect(t.replies()).toEqual([
      Replies.help,
      'Your active integrations: Alpha',
    ]);
    expect(t.zenith.transformText).not.toHaveBeenCalled();
    expect(t.auditRepo.rows[0]).toMatchObject({
      action: 'routing.message',
      target: 'help',
    });
    expect(JSON.stringify(t.auditRepo.rows)).not.toContain('Integrations');
  });

  it('the help reply carries buttons (WHATSAPP-55)', async () => {
    const t = setup();
    await t.router.handle(msg('help'), { id: 'u1' });
    expect(t.outboundRepo.rows[0].buttons).toEqual([
      [
        { text: 'Projects', command: '/projects' },
        { text: 'Status', command: '/status' },
      ],
    ]);
  });

  it('reset clears the conversation context', async () => {
    const t = setup();
    await t.router.handle(msg('help'), { id: 'u1' });
    expect(await t.contexts.find('u1', '111@lid')).not.toBeNull();
    await t.router.handle(msg('reset'), { id: 'u1' });
    expect(await t.contexts.find('u1', '111@lid')).toBeNull();
    expect(t.replies()).toContain(Replies.reset);
  });

  it('never mixes contexts of different users', async () => {
    const t = setup({ u1: [alpha, beta], u2: [alpha, beta] });
    await t.router.handle(msg('use beta'), { id: 'u1' });
    await t.router.handle(msg('status'), { id: 'u2' });
    await t.router.handle(msg('reset'), { id: 'u2' });
    const u1 = await t.contexts.find('u1', '111@lid');
    expect(u1?.selectedIntegrationId).toBe('i-b');
    expect(await t.contexts.find('u2', '111@lid')).toBeNull();
    expect(t.replies()[1]).toContain('Selected: none');
  });

  it('asks for clarification instead of guessing when the target is ambiguous', async () => {
    const t = setup({ u1: [alpha, beta] });
    await t.router.handle(msg('show my latest mail'), { id: 'u1' });
    expect(t.replies()[0]).toContain('Which integration do you mean?');
    expect(t.replies()[0]).toContain('Alpha, Beta');
    expect(t.zenith.transformText).not.toHaveBeenCalled();

    t.zenith.transformText.mockResolvedValue({ text: '{"intent":"status"}' });
    await t.router.handle(msg('use Beta'), { id: 'u1' });
    await t.router.handle(msg('what is going on'), { id: 'u1' });
    expect(t.replies()[2]).toBe(
      'Did you mean "status"? Send "status" to run it.',
    );
    const payload = JSON.parse(t.zenith.transformText.mock.calls[0][1]);
    expect(payload.integrationType).toBe('gmail');
    expect(JSON.stringify(payload)).not.toContain('i-b');
  });

  it('replies once when the same inbound message is handled twice', async () => {
    const t = setup();
    const message = msg('help');
    await t.router.handle(message, { id: 'u1' });
    await t.router.handle(message, { id: 'u1' });
    expect(t.outboundRepo.rows).toHaveLength(1);
    expect(t.queue.add).toHaveBeenCalledTimes(1);
  });

  it('refuses model output with an unregistered intent', async () => {
    const t = setup();
    t.zenith.transformText.mockResolvedValue({
      text: '{"intent":"delete_all_emails"}',
    });
    await t.router.handle(msg('please wipe my inbox'), { id: 'u1' });
    expect(t.replies()).toEqual([Replies.notUnderstood]);
    expect(t.outcomes()).toEqual(['refused']);
  });
});

describe('cross-platform routing (WHATSAPP-54)', () => {
  it('routes a Telegram chat through the same pipeline with a telegram-namespaced reply and actor', async () => {
    const t = setup();
    await t.router.handle(telegramMsg('help'), { id: 'u1' });
    expect(t.outboundRepo.rows[0]).toMatchObject({
      recipientSenderId: 'telegram:42',
    });
    expect(t.auditRepo.rows[0]).toMatchObject({ actor: 'telegram_user' });
  });

  it('still reports whatsapp_user for a WAHA chat', async () => {
    const t = setup();
    await t.router.handle(msg('help'), { id: 'u1' });
    expect(t.auditRepo.rows[0]).toMatchObject({ actor: 'whatsapp_user' });
  });

  it('keeps the selected integration per chat, not per user', async () => {
    const t = setup({
      u1: [
        { id: 'i-a', friendlyName: 'Alpha', type: 'mcp' },
        { id: 'i-b', friendlyName: 'Beta', type: 'gmail' },
      ],
    });
    await t.contexts.update('u1', '111@lid', { selectedIntegrationId: 'i-a' });
    expect(await t.contexts.find('u1', 'telegram:42')).toBeNull();

    await t.contexts.update('u1', 'telegram:42', {
      selectedIntegrationId: 'i-b',
    });
    expect(
      (await t.contexts.find('u1', 'telegram:42'))?.selectedIntegrationId,
    ).toBe('i-b');
    // the WhatsApp chat's own selection is untouched by the Telegram chat's write
    expect(
      (await t.contexts.find('u1', '111@lid'))?.selectedIntegrationId,
    ).toBe('i-a');
  });
});

describe('parseSuggestedCommand', () => {
  it.each([
    ['{"intent":"help"}', 'help'],
    ['```json\n{"intent":"reset_context"}\n```', 'reset'],
    ['{"intent":"unknown"}', null],
    ['{"intent":"help","args":{"to":"x"}}', null],
    ['{"intent":"__proto__"}', null],
    ['sure! {"intent":"help"}', null],
    ['["help"]', null],
  ])('%s -> %s', (output, expected) => {
    expect(parseSuggestedCommand(output)).toBe(expected);
  });
});
