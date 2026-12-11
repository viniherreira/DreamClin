import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, PrivacyContact } from '@/components/legal-page';
import { COMPANY, companyLine } from '@/lib/company';
import { pageMetadata } from '@/lib/seo';

export const metadata: Metadata = pageMetadata({
  title: 'Política de Privacidade',
  description: `Como o ${COMPANY.brand} trata os dados pessoais das clínicas e dos pacientes, de acordo com a LGPD: o que guardamos, para quê e os seus direitos.`,
  path: '/privacidade',
});

/**
 * Política de Privacidade. Texto de partida, escrito a partir do que o sistema
 * faz de verdade; precisa da revisão de um advogado antes de valer como final.
 */
export default function PrivacidadePage() {
  const b = COMPANY.brand;
  return (
    <LegalPage title="Política de Privacidade" updated="8 de dezembro de 2026">
      <p>
        Esta política explica como o {b} trata dados pessoais, de acordo com a Lei Geral de Proteção de Dados (Lei nº 13.709/2018, a
        &ldquo;LGPD&rdquo;).
        {companyLine() && <> O {b} é um serviço de {companyLine()}.</>}
      </p>

      <h2>1. Os dois papéis do {b}</h2>
      <p>O {b} é um sistema de gestão e de relacionamento para clínicas odontológicas e estéticas. Por isso, trata dados em dois papéis:</p>
      <ul>
        <li>
          <strong>Controlador</strong> dos dados de quem contrata e usa o sistema: o cadastro da clínica, das pessoas da equipe e os
          dados de cobrança.
        </li>
        <li>
          <strong>Operador</strong> dos dados que cada clínica coloca no sistema sobre os pacientes dela e sobre os contatos do CRM
          (leads e conversas). Nesses casos, quem decide o que fazer com os dados é a clínica, que é a controladora; o {b} trata os
          dados só para prestar o serviço, conforme as instruções da clínica.
        </li>
      </ul>
      <p>
        Se você é paciente ou contato de uma clínica que usa o {b}, os pedidos sobre os seus dados (acesso, correção, exclusão) devem
        ser feitos à clínica. Nós ajudamos a clínica a atendê-los.
      </p>

      <h2>2. Que dados tratamos</h2>
      <h3>Da clínica e da equipe</h3>
      <ul>
        <li>Nome, e-mail, telefone, perfil de acesso e registros de uso (como entradas no sistema e ações importantes).</li>
        <li>Dados da clínica (nome, CNPJ ou CPF, endereço) e de cobrança do plano.</li>
      </ul>
      <h3>Inseridos pela clínica</h3>
      <ul>
        <li>Pacientes: nome, CPF, telefone, e-mail, data de nascimento, agendamentos, orçamentos, pagamentos e informações clínicas que a clínica registrar (como ficha, anamnese e odontograma).</li>
        <li>CRM: contatos interessados (leads), etapas do funil, tarefas, anotações e as conversas do WhatsApp da clínica, inclusive arquivos enviados e recebidos.</li>
      </ul>

      <h2>3. Para que usamos</h2>
      <ul>
        <li>Prestar o serviço: agenda, confirmações e lembretes, orçamentos, financeiro, CRM e conversas do WhatsApp.</li>
        <li>Criar e proteger as contas, controlar o acesso de cada pessoa e registrar ações sensíveis para auditoria.</li>
        <li>Cobrar o plano e emitir as cobranças.</li>
        <li>Dar suporte, corrigir problemas e melhorar o sistema.</li>
        <li>Cumprir obrigações legais e regulatórias.</li>
      </ul>
      <p>Não vendemos dados pessoais e não os usamos para publicidade de terceiros.</p>

      <h2>4. Bases legais</h2>
      <p>
        Tratamos dados com base na execução do contrato com a clínica, no cumprimento de obrigações legais, no legítimo interesse
        (por exemplo, segurança e prevenção de fraudes) e, para dados de saúde, nas hipóteses do art. 11 da LGPD aplicáveis à
        clínica, como a tutela da saúde por profissionais de saúde. Cabe à clínica, como controladora, ter base legal para os dados
        dos pacientes e contatos dela e, quando necessário, o consentimento para mensagens.
      </p>

      <h2>5. WhatsApp</h2>
      <p>
        As mensagens enviadas e recebidas pelo WhatsApp passam pela plataforma do WhatsApp, da Meta, que também trata esses dados de
        acordo com as políticas dela. As mensagens ficam guardadas no {b} para a clínica acompanhar as conversas. Quem não quiser
        receber mensagens de transmissão pode pedir à clínica, por ela mesma ou pelo próprio WhatsApp, e deixa de recebê-las.
      </p>

      <h3>Anúncios da clínica na Meta</h3>
      <p>
        A clínica pode conectar o {b} ao Gerenciador de Anúncios dela (Facebook e Instagram). Essa conexão é opcional, feita por um
        gestor da clínica na janela da própria Meta, e pode ser desfeita a qualquer momento em CRM &rsaquo; Canais.
      </p>
      <ul>
        <li>
          <strong>O que lemos:</strong> os números de desempenho dos anúncios da conta escolhida (valor investido, alcance, cliques e
          conversas iniciadas), além do nome e da imagem das campanhas e dos anúncios. É só leitura: o {b} não cria, não altera e não
          paga anúncios.
        </li>
        <li>
          <strong>Para quê:</strong> mostrar à clínica quanto custou cada agendamento e cada paciente que veio de anúncio, juntando esses
          números com as etapas do funil do CRM.
        </li>
        <li>
          <strong>O que guardamos:</strong> a chave de acesso que a Meta entrega fica cifrada e nunca aparece na tela. Os números dos
          anúncios não são guardados: são buscados na Meta quando a tela é aberta e ficam em memória por até 15 minutos.
        </li>
        <li>
          <strong>O que enviamos à Meta:</strong> se a clínica deixar ligado, avisamos a Meta quando um contato que veio de anúncio
          agenda ou fecha, com o valor do negócio. Vai só o código do clique no anúncio que a própria Meta gerou. Nome, telefone e
          conteúdo das conversas não são enviados. A clínica pode desligar em Configurações do CRM.
        </li>
        <li>
          <strong>Ao desconectar:</strong> a chave de acesso é apagada na hora e a tela de anúncios para de mostrar os números da Meta.
        </li>
      </ul>

      <h3>Anúncios da clínica no Google Ads</h3>
      <p>
        A clínica pode conectar o {b} à conta do Google Ads dela. Essa conexão é opcional, feita por um gestor da clínica na janela
        do próprio Google, e pode ser desfeita a qualquer momento em CRM &rsaquo; Canais.
      </p>
      <ul>
        <li>
          <strong>O que pedimos ao Google:</strong> só a permissão do Google Ads. Não pedimos acesso a e-mails, contatos, agenda nem
          arquivos da conta do Google.
        </li>
        <li>
          <strong>O que lemos:</strong> a lista das contas de anúncios que o e-mail alcança (nome, número e moeda) e, das contas
          escolhidas, os números de desempenho (valor investido, impressões, cliques e conversões) por campanha, anúncio, dia,
          horário, aparelho, rede, faixa de idade e gênero, além do nome das campanhas, dos grupos e dos anúncios. São números
          somados: não recebemos dados de quem viu ou clicou nos anúncios. É só leitura: o {b} não cria, não altera e não paga
          anúncios.
        </li>
        <li>
          <strong>Para quê:</strong> mostrar à clínica quanto custou cada agendamento e cada paciente que veio de anúncio, juntando esses
          números com as etapas do funil do CRM.
        </li>
        <li>
          <strong>O que guardamos:</strong> a chave de acesso que o Google entrega fica cifrada e nunca aparece na tela. Guardamos
          também o número, o nome e a moeda das contas escolhidas, para saber quais mostrar. Os números dos anúncios não são
          guardados: são buscados no Google quando a tela é aberta e ficam em memória por até 15 minutos.
        </li>
        <li>
          <strong>Com quem compartilhamos:</strong> com ninguém. Esses dados aparecem só para a equipe da própria clínica. Não são
          vendidos, não são usados para publicidade e não são usados para treinar modelos de inteligência artificial. A equipe do{' '}
          {b} só os consulta a pedido da clínica para dar suporte, por segurança ou quando a lei exigir.
        </li>
        <li>
          <strong>Link de anúncio do Google:</strong> quando alguém clica no link da clínica em um anúncio do Google, guardamos o
          código do clique que o próprio Google gerou e os códigos da campanha e do anúncio, para a clínica saber de onde o contato
          veio. Nada disso é enviado de volta ao Google.
        </li>
        <li>
          <strong>Ao desconectar:</strong> a chave de acesso é apagada na hora, pedimos ao Google que retire a autorização e a tela
          de anúncios para de mostrar os números do Google. A clínica também pode retirar o acesso direto na conta do Google, em{' '}
          <a href="https://myaccount.google.com/connections" target="_blank" rel="noopener noreferrer">
            myaccount.google.com/connections
          </a>
          .
        </li>
      </ul>
      <p>
        O uso que o {b} faz das informações recebidas das APIs do Google, e a transferência delas para qualquer outro aplicativo,
        seguem a{' '}
        <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">
          Política de Dados do Usuário dos Serviços de API do Google
        </a>
        , incluindo os requisitos de Uso Limitado.
      </p>
      <p lang="en">
        In English: {b}&apos;s use and transfer to any other app of information received from Google APIs will adhere to the{' '}
        <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements. {b} requests read-only use of the Google Ads scope to show a clinic its own
        campaign performance (cost, impressions, clicks and conversions) next to its CRM funnel. The refresh token is stored
        encrypted, campaign figures are cached for up to 15 minutes and are not stored, and nothing is shared with third parties
        or used to train AI models. A clinic can disconnect at any time in CRM &rsaquo; Canais, which deletes the token and revokes
        the authorization at Google.
      </p>

      <h2>6. Com quem compartilhamos</h2>
      <p>Compartilhamos dados só com fornecedores que precisamos para o serviço funcionar, sob contrato e com segurança:</p>
      <ul>
        <li>Hospedagem e infraestrutura (Vercel e Supabase): o sistema, o banco de dados e os arquivos.</li>
        <li>Login e autenticação (Clerk).</li>
        <li>Cobrança (Asaas).</li>
        <li>Mensagens (WhatsApp Business Platform, da Meta).</li>
        <li>Anúncios, quando a clínica conecta as contas dela (Meta e Google Ads).</li>
        <li>Registro de erros do sistema (Sentry), para corrigir falhas.</li>
      </ul>
      <p>
        Alguns desses fornecedores ficam fora do Brasil, como nos Estados Unidos. Essas transferências seguem o art. 33 da LGPD, com
        cláusulas contratuais e as garantias de segurança desses fornecedores. Também podemos compartilhar dados quando a lei ou uma
        ordem de autoridade exigir.
      </p>

      <h2>7. Segurança</h2>
      <ul>
        <li>CPF, telefone e o texto das conversas ficam cifrados no banco (AES-256-GCM), com chave separada por clínica.</li>
        <li>Cada clínica só vê os próprios dados, e cada pessoa da equipe só acessa o que o perfil dela permite.</li>
        <li>Arquivos ficam em armazenamento privado, abertos só por links temporários.</li>
        <li>Ações sensíveis, como ver o telefone completo de um lead ou apagar dados a pedido, ficam registradas.</li>
      </ul>

      <h2>8. Por quanto tempo guardamos</h2>
      <p>
        Guardamos os dados enquanto a clínica usar o {b}. Quando o contrato termina, a clínica pode pedir uma cópia dos dados; depois
        disso, eles são apagados ou anonimizados em prazo razoável, salvo o que a lei obrigar a guardar (como registros fiscais e de
        acesso). Os prontuários de saúde são de responsabilidade da clínica, que deve observar os prazos de guarda da sua profissão.
      </p>

      <h2>9. Direitos do titular</h2>
      <p>
        A LGPD (art. 18) garante, entre outros, os direitos de confirmar e acessar os dados, corrigi-los, pedir a anonimização, o
        bloqueio ou a eliminação, a portabilidade e informações sobre o compartilhamento. Para pacientes e contatos de uma clínica, o
        pedido vai para a clínica, que tem no sistema as ferramentas para atender (inclusive apagar os dados de uma pessoa no CRM).
        Para os demais casos, fale com a gente em <PrivacyContact />.
      </p>

      <h2>10. Cookies</h2>
      <p>
        Usamos só os cookies necessários para o login e a segurança da sessão. A preferência de tema (claro ou escuro) fica guardada
        no próprio navegador. Não usamos cookies de publicidade.
      </p>

      <h2>11. Mudanças nesta política</h2>
      <p>Podemos atualizar esta política. A data no topo mostra a última mudança; mudanças importantes serão avisadas no sistema.</p>

      <h2>12. Contato</h2>
      <p>
        Dúvidas ou pedidos sobre dados pessoais: <PrivacyContact />. Veja também os <Link href="/termos">Termos de Uso</Link>.
      </p>
    </LegalPage>
  );
}
