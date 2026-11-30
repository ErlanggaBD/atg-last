#!/usr/bin/env bash
# Kompilasi + jalankan uji logika gerbang berhenti firmware ATG-6.0.
# Tidak butuh Arduino IDE, board, motor, atau plat — murni kompilasi host.
set -euo pipefail

cd "$(dirname "$0")"
mkdir -p .build

# -D SENSOR_PULLDOWN_EXT itu WAJIB dan bukan sekadar formalitas: firmware sekarang
# sengaja berhenti dengan #error kalau mode sensornya belum dipilih, supaya
# tidak ada lagi yang terkompilasi diam-diam ke mode yang salah. Harness ini
# memakai mode yang sama dengan unit lapangan ATG (resistor 10k pull-down di
# luar board), supaya yang diuji persis konfigurasi yang dipakai di lapangan.
g++ -std=c++17 -O1 -Wall \
  -D SENSOR_PULLDOWN_EXT \
  -I stubs \
  -o .build/firmware_logic_test \
  firmware_logic_test.cpp

exec ./.build/firmware_logic_test