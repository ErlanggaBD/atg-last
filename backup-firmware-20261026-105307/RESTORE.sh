#!/usr/bin/env bash
# Kembalikan firmware, harness test, dan README ke kondisi SEBELUM perubahan
# ATG-6.1 arah-turun. Jalankan dari mana saja:
#   bash backup-firmware-20261026-105307/RESTORE.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"

cp -a "$HERE/Basic_Test_UDP.ino" \
      "$ROOT/Basic_Test_UDP/Basic_Test_UDP.ino"
cp -a "$HERE/firmware_logic_test.cpp" \
      "$ROOT/tools/firmware-test/firmware_logic_test.cpp"
cp -a "$HERE/README.md" \
      "$ROOT/Basic_Test_UDP/README.md"

echo "OK: firmware, test harness, dan README sudah dikembalikan ke versi awal."
echo "File backup ada di: $HERE"
