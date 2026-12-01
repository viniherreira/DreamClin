import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { FlowIndisponivel, FlowRecusou, decide, listActions, listApprovals, setAgentStatus } = await import('./central');

const pessoa = { ref: 'user_1', name: 'Maria' };
const apr = `apr_${'a'.repeat(32)}`;
const agt = `agt_${'b'.repeat(32)}`;

function flow(status: number, body: unknown) {
  vi.stubEnv('FLOW_URL', 'https://flow.example/');
  vi.stubEnv('FLOW_CONNECTOR_KEY', 'chave-secreta');
  vi.stubEnv('FLOW_SIGNING_SECRET', 'segredo');
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('cliente do Flow', () => {
  it('lê pela conta da clínica, com a chave só no cabeçalho', async () => {
    const fetch = flow(200, { data: [] });
    expect(await listApprovals('acc_1')).toEqual([]);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://flow.example/v1/connector/accounts/acc_1/approvals');
    expect(init.headers.Authorization).toBe('Bearer chave-secreta');
    expect(init.cache).toBe('no-store');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(url).not.toContain('chave-secreta');
  });

  it('pede só ações, e a página seguinte', async () => {
    const fetch = flow(200, { data: [], has_more: false });
    await listActions('acc_1', 'act_x');
    expect(fetch.mock.calls[0][0]).toBe('https://flow.example/v1/connector/accounts/acc_1/actions?kind=action&starting_after=act_x');
  });

  it('toda escrita leva a pessoa', async () => {
    const fetch = flow(200, {});
    await decide('acc_1', apr, 'approve', pessoa, 'pode');
    expect(fetch.mock.calls[0][0]).toBe(`https://flow.example/v1/connector/accounts/acc_1/approvals/${apr}/approve`);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ person: pessoa, note: 'pode' });
    flow(200, {});
    await setAgentStatus('acc_1', agt, 'disabled', pessoa);
  });

  it('id fora do formato não vira caminho', async () => {
    const fetch = flow(200, {});
    await expect(decide('acc_1', '../../keys', 'approve', pessoa)).rejects.toBeInstanceOf(FlowRecusou);
    await expect(setAgentStatus('acc_1', 'agt_1/rules', 'active', pessoa)).rejects.toBeInstanceOf(FlowRecusou);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('separa recusa do Flow de Flow fora do ar', async () => {
    flow(409, { error: { code: 'approval_expired', message: 'x' } });
    await expect(decide('acc_1', apr, 'reject', pessoa)).rejects.toMatchObject({ code: 'approval_expired' });
    flow(500, {});
    await expect(listApprovals('acc_1')).rejects.toBeInstanceOf(FlowIndisponivel);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('rede')));
    await expect(listApprovals('acc_1')).rejects.toBeInstanceOf(FlowIndisponivel);
  });
});
