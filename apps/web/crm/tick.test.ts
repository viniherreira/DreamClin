import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
const reportError = vi.fn(async () => undefined);
const parte = (name: string, value: unknown = name) => vi.fn(async () => (calls.push(name), value));

vi.mock('@/lib/observability', () => ({ reportError }));
vi.mock('./stage-automations', () => ({ runDueAutomations: parte('automations', 3) }));
vi.mock('./broadcasts', () => ({
  startDueBroadcasts: vi.fn(async () => {
    calls.push('broadcastsStarted');
    throw new Error('Meta fora do ar');
  }),
  finishBroadcasts: parte('broadcastsDone'),
}));
vi.mock('./cloud-send', () => ({ processCloudQueue: parte('cloudSent') }));
vi.mock('@/lib/campaigns', () => ({ runCampaigns: parte('campaigns') }));
vi.mock('@/lib/confirmation-resend-server', () => ({ sendConfirmationResends: parte('confirmationResends') }));
vi.mock('@/lib/review-invites-server', () => ({ sendReviewInvites: parte('reviewInvites') }));
vi.mock('./no-channel', () => ({ settleWithoutChannel: parte('withoutChannel') }));
vi.mock('./bot', () => ({ wakeBots: parte('botsWoken'), startNoReplyBots: parte('botsNoReply'), expireBots: parte('botsExpired') }));
vi.mock('@/lib/cpf-hash', () => ({ fillMissingCpfHashes: parte('cpfHashes') }));
vi.mock('@/lib/key-rotation', () => ({ reencryptWithCurrentKey: parte('keyRotation') }));

describe('runTick', () => {
  beforeEach(() => {
    calls.length = 0;
    reportError.mockClear();
  });

  it('uma parte que quebra não impede as outras e vai para o Sentry', async () => {
    const { runTick } = await import('./tick');
    const r = await runTick(new Date('2026-12-10T12:00:00Z'));
    expect(calls).toEqual([
      'automations',
      'broadcastsStarted',
      'campaigns',
      'confirmationResends',
      'reviewInvites',
      'cloudSent',
      'withoutChannel',
      'broadcastsDone',
      'botsWoken',
      'botsNoReply',
      'botsExpired',
      'cpfHashes',
      'keyRotation',
    ]);
    expect(r.automations).toBe(3);
    expect(r.broadcastsStarted).toEqual({ error: 'falhou' });
    expect(r.keyRotation).toBe('keyRotation');
    expect(r.failed).toEqual(['broadcastsStarted']);
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), { cron: 'crm-tick', etapa: 'broadcastsStarted' });
  });
});
