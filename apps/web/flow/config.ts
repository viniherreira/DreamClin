/** Sem as três variáveis, o conector não existe: rotas em 404 e nada na tela. */
export interface FlowConfig {
  url: string;
  connectorKey: string;
  signingSecret: string;
}

export function flowConfig(env: Record<string, string | undefined> = process.env): FlowConfig | null {
  const url = env.FLOW_URL?.replace(/\/$/, '');
  const connectorKey = env.FLOW_CONNECTOR_KEY;
  const signingSecret = env.FLOW_SIGNING_SECRET;
  return url && connectorKey && signingSecret ? { url, connectorKey, signingSecret } : null;
}
