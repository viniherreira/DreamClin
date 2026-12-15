#!/usr/bin/env bash
# Cópia de segurança do banco, trancada com senha e conferida.
#
#   copia-de-seguranca.sh fazer <arquivo.gpg>      copia, confere e tranca
#   copia-de-seguranca.sh restaurar <arquivo.gpg>  abre e põe num banco NOVO e vazio
#
# O repositório já foi público e o registro do GitHub pode ser lido por outros:
# nada aqui mostra dado, quantidade, endereço do banco nem a mensagem original
# do Postgres. Passo a passo em docs/COPIA-DE-SEGURANCA.md.
set -euo pipefail
umask 077

tmp="$(mktemp -d)"
limpar=""
trap '[ -z "$limpar" ] || psql -qX "$CONFERIR_DATABASE_URL" -c "DROP DATABASE IF EXISTS $limpar" >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT

erro() { echo "ERRO: $1" >&2; exit 1; }
precisa() { [ -n "${!1:-}" ] || erro "falta a variável $1."; }
numero() { psql -qXAt "$1" -c "$2" 2>/dev/null; }

TABELAS="select count(*) from pg_tables where schemaname='public'"
LINHAS='select (select count(*) from public.tenants) + (select count(*) from public.patients) + (select count(*) from public.appointments)'

senha() {
  precisa BACKUP_SENHA
  [ "${#BACKUP_SENHA}" -ge 20 ] || erro "a senha da cópia precisa de pelo menos 20 caracteres."
}

# A senha vai por um canal à parte (fd 3), nunca na linha de comando.
tranca() { gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 -o "$2" "$1" 3<<<"$BACKUP_SENHA" 2>/dev/null; }
abre() { gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 --decrypt -o "$2" "$1" 3<<<"$BACKUP_SENHA" 2>/dev/null; }

# O banco novo já nasce com o esquema "public"; a cópia traz o dela.
poe() {
  psql -qX "$2" -v ON_ERROR_STOP=1 -c 'DROP SCHEMA IF EXISTS public' >/dev/null 2>&1 || erro "o banco de destino não está vazio."
  pg_restore --no-owner --no-privileges --exit-on-error --single-transaction -d "$2" "$1" >/dev/null 2>&1 || erro "a cópia não abriu no banco de destino."
}

fazer() {
  local destino="$1" antes_t antes_l depois_t depois_l volta banco
  precisa BACKUP_DATABASE_URL; precisa CONFERIR_DATABASE_URL; senha
  # O banco da conferência é criado e apagado aqui: só na própria máquina.
  [[ "$CONFERIR_DATABASE_URL" =~ @(localhost|127\.0\.0\.1):[0-9]+/[a-z_]+$ ]] || erro "o banco da conferência precisa ser local."

  antes_t="$(numero "$BACKUP_DATABASE_URL" "$TABELAS")" && antes_l="$(numero "$BACKUP_DATABASE_URL" "$LINHAS")" || erro "não consegui ler o banco. Confira BACKUP_DATABASE_URL."
  [ "$antes_l" -gt 0 ] || erro "o banco está vazio: nada para copiar."
  pg_dump "$BACKUP_DATABASE_URL" --schema=public --format=custom --no-owner --no-privileges -f "$tmp/copia.dump" 2>/dev/null || erro "a cópia do banco falhou."

  # Confere o arquivo já trancado: é ele que vai ser guardado.
  tranca "$tmp/copia.dump" "$destino" || erro "não consegui trancar a cópia."
  abre "$destino" "$tmp/volta.dump" || erro "a cópia trancada não abriu com a senha."
  banco="copia_conferencia_$$"
  psql -qX "$CONFERIR_DATABASE_URL" -c "CREATE DATABASE $banco" >/dev/null 2>&1 || erro "não consegui criar o banco da conferência."
  limpar="$banco"
  volta="${CONFERIR_DATABASE_URL%/*}/$banco"
  poe "$tmp/volta.dump" "$volta"
  depois_t="$(numero "$volta" "$TABELAS")"; depois_l="$(numero "$volta" "$LINHAS")"
  # O sistema segue em uso durante a cópia: uma diferença pequena é normal.
  [ "$depois_t" = "$antes_t" ] && [ "$depois_l" -ge $((antes_l * 95 / 100)) ] || { rm -f "$destino"; erro "a cópia voltou incompleta."; }
  echo "Cópia feita, trancada e conferida (restaurada num banco descartável)."
}

restaurar() {
  precisa RESTAURAR_DATABASE_URL; senha
  # Nunca por cima de um banco em uso.
  [ "$(numero "$RESTAURAR_DATABASE_URL" "$TABELAS")" = 0 ] || erro "o banco de destino não está vazio (ou não abriu). Use um banco novo."
  abre "$1" "$tmp/copia.dump" || erro "a cópia não abriu: senha errada ou arquivo com defeito."
  poe "$tmp/copia.dump" "$RESTAURAR_DATABASE_URL"
  echo "Pronto: a cópia está no banco de destino."
}

case "${1:-}" in
  fazer) [ -n "${2:-}" ] || erro "diga o nome do arquivo."; fazer "$2" ;;
  restaurar) [ -f "${2:-}" ] || erro "arquivo não encontrado."; restaurar "$2" ;;
  *) erro "use: fazer <arquivo> ou restaurar <arquivo>." ;;
esac
