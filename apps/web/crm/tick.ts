import { expireBots, startNoReplyBots, wakeBots } from './bot';
import { finishBroadcasts, startDueBroadcasts } from './broadcasts';
import { processCloudQueue } from './cloud-send';
import { settleWithoutChannel } from './no-channel';
import { runDueAutomations } from './stage-automations';
import { runCampaigns } from '@/lib/campaigns';
import { sendConfirmationResends } from '@/lib/confirmation-resend-server';
import { fillMissingCpfHashes } from '@/lib/cpf-hash';
import { reencryptWithCurrentKey } from '@/lib/key-rotation';
import { sendReviewInvites } from '@/lib/review-invites-server';
import { reportError } from '@/lib/observability';

/**
 * O relógio do CRM: o que precisa acontecer sem ninguém na tela. O pg_cron do
 * Supabase chama /api/cron/crm-tick a cada minuto (a Vercel no plano Hobby só
 * tem crons diários).
 *
 * Cada parte tem limite por rodada, para caber no tempo de uma função.
 */
export async function runTick(now: Date = new Date()) {
  const failed: string[] = [];
  /**
   * Cada parte num try próprio: uma que quebra (a Meta fora do ar, um dado
   * estranho) não pode deixar as outras sem rodar o minuto inteiro. A falha vai
   * para o Sentry com o nome da parte, e a parte aparece em `failed`.
   */
  async function step<T>(name: string, run: () => Promise<T>): Promise<T | { error: string }> {
    try {
      return await run();
    } catch (err) {
      failed.push(name);
      await reportError(err, { cron: 'crm-tick', etapa: name });
      return { error: 'falhou' };
    }
  }

  const automations = await step('automations', () => runDueAutomations(now, { budgetMs: 10_000 }));
  // Tempo de cada parte: a função tem 60 segundos no total.
  const broadcastsStarted = await step('broadcastsStarted', () => startDueBroadcasts(now, 10_000));
  // Campanhas da clínica (Pacientes), na mesma batida do relógio.
  const campaigns = await step('campaigns', () => runCampaigns(now, { budgetMs: 6_000 }));
  // Avisos da agenda que dependem da hora: reenvio da confirmação e convite de avaliação.
  const confirmationResends = await step('confirmationResends', () => sendConfirmationResends(now, { budgetMs: 6_000 }));
  const reviewInvites = await step('reviewInvites', () => sendReviewInvites(now, { budgetMs: 3_000 }));
  // A fila cedeu 9 segundos para os dois de cima: o total continua dentro dos 60.
  const cloudSent = await step('cloudSent', () => processCloudQueue(now, { budgetMs: 16_000 }));
  const withoutChannel = await step('withoutChannel', () => settleWithoutChannel(now));
  const broadcastsDone = await step('broadcastsDone', () => finishBroadcasts(now));
  // Robôs com hora marcada ("sem resposta", pausa) antes de expirar os parados.
  const botsWoken = await step('botsWoken', () => wakeBots(now));
  const botsNoReply = await step('botsNoReply', () => startNoReplyBots(now));
  const botsExpired = await step('botsExpired', () => expireBots(now));
  // Manutenção: índice cego do CPF dos pacientes antigos (F-15). Zera sozinho.
  const cpfHashes = await step('cpfHashes', () => fillMissingCpfHashes());
  // Troca da chave mestra (F-16): parada enquanto a chave atual é a 1.
  const keyRotation = await step('keyRotation', () => reencryptWithCurrentKey());
  return {
    automations,
    broadcastsStarted,
    campaigns,
    confirmationResends,
    reviewInvites,
    cloudSent,
    withoutChannel,
    broadcastsDone,
    botsWoken,
    botsNoReply,
    botsExpired,
    cpfHashes,
    keyRotation,
    failed,
  };
}
