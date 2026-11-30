// Stub EthernetUDP — no-op, cukup agar firmware bisa dikompilasi di host.
#pragma once

#include "Ethernet.h"

// Antrian paket yang bisa disuntikkan oleh harness. Default kosong, jadi
// firmware yang memanggil udpEvent() di luar tes tidak berubah perilakunya.
extern const char *g_injectPacket;

class StubEthernetUDP {
 public:
  void begin(unsigned int) {}
  void beginPacket(IPAddress, unsigned int) {}
  void endPacket() {}
  // respond() menulis lewat Udp saat sumber perintah adalah UDP.
  void print(const String &s) { stub_serialOut += s.c_str(); }
  void print(const char *s) { stub_serialOut += s; }
  int parsePacket() { return (g_injectPacket != nullptr) ? (int)strlen(g_injectPacket) : 0; }
  int read(char *buf, int len) {
    if (g_injectPacket == nullptr) return 0;
    int n = (int)strlen(g_injectPacket);
    if (n > len) n = len;
    memcpy(buf, g_injectPacket, n);
    g_injectPacket = nullptr; // sekali baca
    return n;
  }
  IPAddress remoteIP() { return IPAddress(); }
  unsigned int remotePort() { return 0; }
};

// Firmware mendeklarasikan `EthernetUDP Udp;` — nama itu harus ada di stub.
typedef StubEthernetUDP EthernetUDP;