#!/usr/bin/env bash
# No publica por sí mismo. Conserva la autorización y el lock existentes de Áreas.
set -euo pipefail
[[ $# -ge 4 && "$1" == '--config' && "$2" = /* && "$3" == '--' ]] || {
  printf '%s\n' 'uso: with-publication-gate.sh --config /config-areas-privada.json -- comando-autorizado [argumentos...]' >&2
  exit 64
}
config=$2
shift 3
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
# Áreas adquiere primero el lock y valida la orden. M14 corre dentro del mismo lock.
exec bash "$root/scripts/areas/with-publication-lock.sh" --config "$config" -- \
  node "$root/scripts/m14/release-command.mjs" -- "$@"
