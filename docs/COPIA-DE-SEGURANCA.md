# Cópia de segurança do banco

Todo dia, às 3h17 da manhã, o GitHub copia o banco inteiro, tranca com senha,
restaura a cópia num banco descartável para ter certeza de que ela abre e guarda
num depósito particular. Se algo falhar, o GitHub manda um e-mail.

**Está desligada até os passos abaixo serem feitos.** Só o dono faz, porque
envolvem criar conta e senha. Nenhuma senha deve ser mandada no chat.

## O que entra e o que fica de fora

- Entra: pacientes, agenda, prontuário, orçamentos, financeiro, CRM, tudo que é tabela.
- Fica de fora: os **arquivos** enviados (fotos, raio-x, documentos), que moram no
  armazenamento do Supabase, e as contas de login, que são do Clerk.
- CPF e telefone ficam embaralhados no banco. Para ler depois de restaurar é preciso
  a `ENCRYPTION_MASTER_KEY` que está na Vercel. **Guarde uma cópia dela no seu
  gerenciador de senhas.** Sem ela, esses campos não voltam.

## Ligar (uma vez, uns 20 minutos)

### 1. Deixe o repositório privado

No GitHub: **Settings → General → Danger Zone → Change visibility → Private**.

### 2. Crie a senha da cópia

No seu gerenciador de senhas, gere uma senha com 30 letras e números e guarde
com o nome "DreamClin, senha da cópia". **Se ela se perder, nenhuma cópia abre.**

### 3. Crie o depósito

Sugestão: Backblaze B2 (confira no site o espaço grátis de hoje; o banco inteiro
tem 59 MB e a cópia sai menor).

1. Crie a conta em https://www.backblaze.com e ligue a verificação em duas etapas.
2. **Buckets → Create a Bucket**: nome único (ex.: `dreamclin-copias-` e uns números),
   **Private**, com criptografia ligada.
3. Em **Lifecycle Settings** do bucket, escolha regras próprias:
   - `diaria/`: esconder depois de 35 dias, apagar 1 dia depois;
   - `mensal/`: esconder depois de 365 dias, apagar 1 dia depois.
4. **Application Keys → Add a New Application Key**: só para esse bucket e com
   permissão **Write Only**. Assim, quem roubar essa chave não lê nem apaga nada.

### 4. Crie um acesso ao banco que só lê

No Supabase, **SQL Editor**, com uma senha nova só de letras e números (guarde no
gerenciador; não use a senha do banco):

```sql
create role copia_seguranca login bypassrls password 'TROQUE-POR-UMA-SENHA-NOVA';
grant pg_read_all_data to copia_seguranca;
```

Depois, em **Connect → Session pooler**, copie o endereço e troque o usuário
`postgres` por `copia_seguranca` (o que vem depois do ponto fica igual) e a senha:

```
postgresql://copia_seguranca.CODIGO-DO-PROJETO:SENHA@...pooler.supabase.com:5432/postgres
```

Tem que ser o **Session pooler**, porta **5432**.

### 5. Guarde os segredos no GitHub

**Settings → Secrets and variables → Actions → New repository secret**, um de cada vez:

| Nome | O que colocar |
| --- | --- |
| `BACKUP_DATABASE_URL` | o endereço do passo 4 |
| `BACKUP_SENHA` | a senha do passo 2 |
| `BACKUP_S3_ENDPOINT` | o Endpoint do bucket (ex.: `s3.us-east-005.backblazeb2.com`) |
| `BACKUP_S3_BUCKET` | o nome do bucket |
| `BACKUP_S3_KEY_ID` | o `keyID` da chave |
| `BACKUP_S3_KEY` | o `applicationKey` (aparece uma vez só) |

### 6. Teste

**Actions → Cópia de segurança → Run workflow**. Em poucos minutos tem que ficar
verde com "Cópia de ... guardada", e o arquivo aparece no bucket em `diaria/`.
Enquanto esse teste não passar, considere que não existe cópia.

Se o repositório continuar público e ficar 60 dias sem nenhuma mudança, o GitHub
desliga rotinas agendadas. Vale olhar a aba Actions uma vez por mês.

## Restaurar

**Nunca restaure por cima do banco em uso.** A rotina recusa banco que não esteja vazio.

1. Crie um projeto novo no Supabase.
2. Baixe do bucket a cópia do dia desejado.
3. Num computador com as ferramentas do Postgres 17 e o `gpg`, pelo Git Bash:

   ```bash
   read -rs BACKUP_SENHA && export BACKUP_SENHA                         # a senha do passo 2
   read -rs RESTAURAR_DATABASE_URL && export RESTAURAR_DATABASE_URL     # Session pooler do projeto NOVO
   bash scripts/copia-de-seguranca.sh restaurar dreamclin-AAAA-MM-DD.gpg
   ```

4. Confira no projeto novo se os pacientes e a agenda estão lá.
5. Só então troque `DATABASE_URL` e `DIRECT_URL` na Vercel e publique de novo.
   O relógio do CRM precisa ser criado outra vez: `docs/producao/relogio-crm.sql`.

Faça um ensaio a cada seis meses: cópia que nunca foi restaurada não é garantia.
