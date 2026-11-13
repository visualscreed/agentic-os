#!/usr/bin/env bash
# Tages-Check für die Cockpit-Inbox. Aufruf aus ~/hq/tools/daily-check.sh oder einzeln.
# Meldet fehlerhafte Dateien und Einträge, die länger als 7 Tage offen sind. Gibt nie Inhalte von Einträgen aus,
# nur Kennungen und Titel. Rückgabewert 0 = alles gültig, 1 = fehlerhafte Dateien.
set -u
hier="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo "== Cockpit-Inbox ($(date -u +%F' '%H:%M' UTC')) =="
"$hier/cockpit-inbox" pruefen --max-alter-tage "${COCKPIT_MAX_ALTER_TAGE:-7}"
