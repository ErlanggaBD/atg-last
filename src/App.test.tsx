import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import App from './App';

// Bridge desktopApp hanya tersedia di dalam Electron. Di lingkungan test kita
// install mock agar alur connect/disconnect dan pengiriman paket bisa diuji.
// `emitRx` dipakai tes untuk mensimulasikan balasan firmware (RX) asli,
// misalnya POS_DONE:<mm> / HOME_DONE — sekuens menunggu balasan inilah.
let emitRx: (payload: string) => void = () => {};

function installDesktopBridge() {
  Object.defineProperty(window, 'desktopApp', {
    configurable: true,
    value: {
      isDesktop: true,
      close: vi.fn(),
      loadLastCalibration: vi.fn(async () => null),
      saveLastCalibration: vi.fn(() => true),
      connectHardware: vi.fn(async () => ({ ok: true, connected: true, message: 'ok' })),
      disconnectHardware: vi.fn(async () => ({ ok: true, connected: false, message: 'ok' })),
      sendHardware: vi.fn(async () => ({ ok: true, message: 'sent' })),
      onHardwareLog: vi.fn((cb: (log: { direction: 'TX' | 'RX' | 'SYS'; payload: string; status: 'OK' | 'ERR' | 'INFO' }) => void) => {
        emitRx = (payload: string) => cb({ direction: 'RX', payload, status: 'OK' });
        return () => {};
      }),
      onHardwareState: vi.fn(() => () => {})
    }
  });
}

const connectViaHeader = async () => {
  fireEvent.click(document.getElementById('btn-toggle-tcp') as HTMLButtonElement);
  await act(async () => {});
};

// ===== KOREKSI SENIOR: posisi pilar hanya ditampilkan setelah sensor A1 =====
// Dua elemen yang dipakai assertions (lihat MotorTrackVisualizer.tsx):
//   #lbl-motor-posisi            → chip "MOTOR: <posisi> m" (hanya saat posisinya diketahui)
//   #lbl-posisi-belum-diketahui  → chip "Mencari sensor …"/"Posisi belum diketahui"
const posisiPilar = () => document.getElementById('lbl-motor-posisi')?.textContent ?? null;
const posisiBelumDiketahui = () => document.getElementById('lbl-posisi-belum-diketahui')?.textContent ?? null;

describe('App (smoke test)', () => {
  it('aplikasi boot tanpa error dan menampilkan menu + tabel dengan checkbox', { timeout: 15000 }, () => {
    render(<App />);
    // Mode KALIBRASI aktif di awal
    expect(screen.getByText('1. KALIBRASI')).toBeTruthy();
    // Kolom header tabel yang diharapkan (versi dengan kolom Uji/Check)
    expect(screen.getByText('Uji')).toBeTruthy();
    expect(screen.getByText('Std Naik')).toBeTruthy();
    expect(screen.getByText('Std Turun')).toBeTruthy();
    expect(screen.getByText('Naik (mm)')).toBeTruthy();
    expect(screen.getByText('Turun (mm)')).toBeTruthy();
    // Checkbox titik uji tersedia
    expect(screen.queryAllByRole('checkbox').length).toBeGreaterThan(0);
    expect(screen.getByText(/Pilih Semua Titik/)).toBeTruthy();
  });
});

describe('App — proteksi saat belum terhubung ke hardware', () => {
  beforeEach(() => {
    installDesktopBridge();
  });

  afterEach(() => {
    cleanup();
  });

  it('memblokir aksi perintah hardware saat offline dan menampilkan popup peringatan', () => {
    render(<App />);

    // Klik PENGUJIAN NAIK saat belum terhubung → sekuens TIDAK berjalan, muncul popup
    fireEvent.click(document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement);
    expect(screen.getByText(/BELUM TERHUBUNG KE HARDWARE/)).toBeTruthy();
    expect(screen.queryByText(/Sekuens Motor Sedang Berjalan/)).toBeNull();

    // Tutup popup
    fireEvent.click(document.getElementById('btn-connection-close') as HTMLButtonElement);
    expect(screen.queryByText(/BELUM TERHUBUNG KE HARDWARE/)).toBeNull();
  });

  it('menampilkan popup saat ZERO/HOME/klik titik track/E-STOP ditekan dalam keadaan offline', () => {
    render(<App />);

    const expectBlocked = () => {
      expect(screen.getByText(/BELUM TERHUBUNG KE HARDWARE/)).toBeTruthy();
      fireEvent.click(document.getElementById('btn-connection-close') as HTMLButtonElement);
      expect(screen.queryByText(/BELUM TERHUBUNG KE HARDWARE/)).toBeNull();
    };

    fireEvent.click(document.getElementById('btn-toolbar-zero') as HTMLButtonElement);
    expectBlocked();

    fireEvent.click(document.getElementById('btn-toolbar-home') as HTMLButtonElement);
    expectBlocked();

    fireEvent.click(document.getElementById('track-tick-6') as HTMLButtonElement);
    expectBlocked();

    fireEvent.click(document.getElementById('btn-emergency-stop') as HTMLButtonElement);
    expectBlocked();
  });

  it('saat sudah terhubung, cukup ZERO (tanpa HOME) untuk membuka pergerakan', async () => {
    render(<App />);
    await connectViaHeader();

    // Terhubung → host:port tampil di header & status bar
    expect(screen.getAllByText(/192\.168\.1\.103:8888/).length).toBeGreaterThan(0);

    // ATG-6.1: ZERO langsung aktif walau belum HOME.
    expect((document.getElementById('btn-toolbar-zero') as HTMLButtonElement).disabled).toBe(false);
    // PENGUJIAN masih non-aktif sampai ZERO_DONE.
    expect((document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement).disabled).toBe(true);

    // Klik titik track sebelum kalibrasi → peringatan "belum dikalibrasi"
    fireEvent.click(document.getElementById('track-tick-6') as HTMLButtonElement);
    expect(screen.getByText(/MOTOR BELUM DIKALIBRASI/)).toBeTruthy();
    fireEvent.click(document.getElementById('btn-calibration-close') as HTMLButtonElement);
    expect(screen.queryByText(/MOTOR BELUM DIKALIBRASI/)).toBeNull();

    // ZERO bisa dijalankan langsung tanpa HOME, tanpa popup koneksi
    fireEvent.click(document.getElementById('btn-toolbar-zero') as HTMLButtonElement);
    expect(screen.queryByText(/BELUM TERHUBUNG KE HARDWARE/)).toBeNull();

    // Firmware membalas ZERO_DONE → PENGUJIAN ikut aktif (HOME tetap tak perlu)
    await act(async () => {
      emitRx('ZERO_DONE');
    });
    expect((document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement).disabled).toBe(false);
    expect((document.getElementById('btn-toolbar-uji-turun') as HTMLButtonElement).disabled).toBe(false);

    // HOME tetap tersedia sebagai kalibrasi opsional
    expect((document.getElementById('btn-toolbar-home') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('App — auto-reconnect', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installDesktopBridge();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('menyambung otomatis setelah koneksi putus tanpa perlu klik manual', async () => {
    render(<App />);
    // Awal: belum terhubung
    expect((document.getElementById('btn-toggle-tcp') as HTMLButtonElement).textContent).toContain('DISCONNECTED');

    // Tunggu 5 detik → auto-reconnect mencoba dan berhasil
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    await act(async () => {});

    expect((document.getElementById('btn-toggle-tcp') as HTMLButtonElement).textContent).toContain('192.168.1.103:8888');
    expect(screen.getAllByText(/192\.168\.1\.103:8888/).length).toBeGreaterThan(0);
  });

  it('tidak auto-reconnect setelah diputus secara manual', async () => {
    render(<App />);

    // Hubungkan manual → sudah terhubung
    fireEvent.click(document.getElementById('btn-toggle-tcp') as HTMLButtonElement);
    await act(async () => {});
    expect((document.getElementById('btn-toggle-tcp') as HTMLButtonElement).textContent).toContain('192.168.1.103:8888');

    // Putus manual
    fireEvent.click(document.getElementById('btn-toggle-tcp') as HTMLButtonElement);
    await act(async () => {});
    expect((document.getElementById('btn-toggle-tcp') as HTMLButtonElement).textContent).toContain('DISCONNECTED');

    // Setelah 5 detik, tetap tidak tersambung (diputus manual = jangan auto-konek)
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    await act(async () => {});
    expect((document.getElementById('btn-toggle-tcp') as HTMLButtonElement).textContent).toContain('DISCONNECTED');
  });

  it('mode KALIBRASI: semua titik otomatis tercentang saat dipilih', async () => {
    render(<App />);

    // Kondisi awal: seluruh 13 titik tercentang
    expect((document.getElementById('chk-point-5') as HTMLInputElement).checked).toBe(true);
    expect((document.getElementById('chk-point-17') as HTMLInputElement).checked).toBe(true);

    // Pindah ke TERA_ULANG → semua titik dikosongkan
    fireEvent.click(document.getElementById('btn-menu-tera-ulang') as HTMLButtonElement);
    await act(async () => {
      await Promise.resolve();
    });
    expect((document.getElementById('chk-point-5') as HTMLInputElement).checked).toBe(false);
    expect((document.getElementById('chk-point-17') as HTMLInputElement).checked).toBe(false);

    // Kembali ke KALIBRASI → semua titik harus tercentang lagi otomatis
    fireEvent.click(document.getElementById('btn-menu-kalibrasi') as HTMLButtonElement);
    await act(async () => {
      await Promise.resolve();
    });
    for (let meter = 5; meter <= 17; meter++) {
      expect((document.getElementById(`chk-point-${meter}`) as HTMLInputElement).checked).toBe(true);
    }
  });

  it('mode KALIBRASI: operator tetap boleh men-uncheck sebagian titik', async () => {
    render(<App />);

    //boleh diubah manual, tapi muncul peringatan karena kurang dari 13 titik
    fireEvent.click(document.getElementById('chk-point-17') as HTMLInputElement);
    await act(async () => {
      await Promise.resolve();
    });
    expect((document.getElementById('chk-point-17') as HTMLInputElement).checked).toBe(false);
    expect(document.getElementById('warn-kalibrasi-belum-lengkap')).not.toBeNull();
  });
});

describe('App — pengujian hanya mengunjungi titik yang dicentang', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installDesktopBridge();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('PENGUJIAN NAIK menunggu POS_DONE asli dari firmware di tiap titik (berhenti fisik)', { timeout: 30000 }, async () => {
    render(<App />);

    // Hubungkan ke hardware terlebih dahulu (syarat sebelum sekuens berjalan)
    await connectViaHeader();

    // Matikan titik 15, 16, 17 → hanya 5..14 yang aktif (10 titik).
    // Catatan: di mode KALIBRASI operator tetap boleh men-uncheck sebagian titik
    // (hanya saat MEMILIH mode KALIBRASI semua titik yang otomatis tercentang).
    // Skenario 10 dari 13 titik ini tidak mungkin di TERA_ULANG karena mode itu
    // membatasi maksimal 5 titik aktif.
    fireEvent.click(document.getElementById('chk-point-15') as HTMLInputElement);
    fireEvent.click(document.getElementById('chk-point-16') as HTMLInputElement);
    fireEvent.click(document.getElementById('chk-point-17') as HTMLInputElement);

    // Hanya 5..14 yang tetap tercentang
    expect((document.getElementById('chk-point-5') as HTMLInputElement).checked).toBe(true);
    expect((document.getElementById('chk-point-14') as HTMLInputElement).checked).toBe(true);
    expect((document.getElementById('chk-point-15') as HTMLInputElement).checked).toBe(false);
    expect((document.getElementById('chk-point-17') as HTMLInputElement).checked).toBe(false);

    // Sebelum kalibrasi, tombol PENGUJIAN non-aktif (butuh ZERO_DONE)
    expect((document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement).disabled).toBe(true);

    // Kalibrasi (HOME opsional): HOME (HOME_DONE) lalu ZERO (ZERO_DONE).
    // Posisi akhir setelah ZERO selalu 4,7 m, sama saja apakah HOME dulu atau tidak.
    fireEvent.click(document.getElementById('btn-toolbar-home') as HTMLButtonElement);
    await act(async () => {
      emitRx('HOME_DONE');
    });
    // ZERO sudah aktif; PENGUJIAN masih non-aktif sampai ZERO_DONE.
    expect((document.getElementById('btn-toolbar-zero') as HTMLButtonElement).disabled).toBe(false);
    expect((document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(document.getElementById('btn-toolbar-zero') as HTMLButtonElement);
    await act(async () => {
      emitRx('ZERO_DONE');
    });
    expect((document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement).disabled).toBe(false);

    // Mulai PENGUJIAN NAIK
    fireEvent.click(document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement);
    expect(screen.getByText(/Sekuens Motor Sedang Berjalan/)).toBeTruthy();

    const visitedMeters: number[] = [];

    // Motor bergerak fisik ke tiap titik. Popup HANYA muncul setelah firmware
    // membalas POS_DONE:<mm> — tanda motor benar-benar berhenti (sensor A0
    // penanda meter / posisi target), bukan hasil simulasi animasi lokal.
    for (let step = 0; step < 10; step++) {
      const meter = 5 + step;
      await act(async () => {
        emitRx(`POS_DONE:${meter * 1000}`);
        vi.advanceTimersByTime(0);
      });

      const modal = document.getElementById('modal-measurement') as HTMLElement;
      expect(modal).not.toBeNull();
      const match = modal.textContent?.match(/Titik\s+(\d+)\s+m\s*[—-]\s*Uji Naik/);
      expect(match).not.toBeNull();
      visitedMeters.push(Number(match?.[1]));

      // Isi nilai lalu Simpan
      fireEvent.change(document.getElementById('input-measurement-value') as HTMLInputElement, {
        target: { value: (Number(match?.[1]) * 1000).toString() }
      });
      await act(async () => {
        fireEvent.click(document.getElementById('btn-measurement-save') as HTMLButtonElement);
      });
    }

    // Urutan titik yang dikunjungi harus 5,6,7,...,14
    expect(visitedMeters).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);

    // Pastikan tidak ada titik > 14 yang dikunjungi
    expect(Math.max(...visitedMeters)).toBeLessThanOrEqual(14);

    // Majukan waktu lebih jauh untuk memastikan motor tidak lanjut ke 15/16/17
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(document.getElementById('modal-measurement')).toBeNull();

    // Sequence selesai → status siap kembali
    expect(screen.queryByText(/Sekuens Motor Sedang Berjalan/)).toBeNull();
    expect(screen.getByText(/Controller Siap Menerima Perintah UDP/)).toBeTruthy();

    // Motor berhenti di 14m (dikonfirmasi POS_DONE:14000), bukan di home/17m
    expect(screen.getByText(/14\.000m/)).toBeTruthy();
  });
});

// ===== ATG-6.0: notifikasi akhir sekuens =====
// Popup "pengujian selesai" HANYA muncul saat titik tercentang TERAKHIR selesai
// diisi dan operator menekan Simpan. Batal/Esc (dan Lewati Titik) mengakhiri
// sekuens tanpa popup.
describe('App — notifikasi pengujian selesai', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installDesktopBridge();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  // Siapkan kondisi: terhubung, sudah HOME + ZERO, dan hanya titik 5 & 6 yang
  // tercentang supaya sekuens hanya dua langkah.
  const reachReadyTwoPoints = async () => {
    render(<App />);
    await connectViaHeader();
    fireEvent.click(document.getElementById('btn-toolbar-home') as HTMLButtonElement);
    await act(async () => {
      emitRx('HOME_DONE');
    });
    fireEvent.click(document.getElementById('btn-toolbar-zero') as HTMLButtonElement);
    await act(async () => {
      emitRx('ZERO_DONE');
    });
    for (let m = 7; m <= 17; m++) {
      fireEvent.click(document.getElementById(`chk-point-${m}`) as HTMLInputElement);
    }
  };

  const saveAtMeter = async (meter: number) => {
    await act(async () => {
      emitRx(`POS_DONE:${meter * 1000}`);
      vi.advanceTimersByTime(0);
    });
    fireEvent.change(document.getElementById('input-measurement-value') as HTMLInputElement, {
      target: { value: (meter * 1000).toString() }
    });
    await act(async () => {
      fireEvent.click(document.getElementById('btn-measurement-save') as HTMLButtonElement);
    });
  };

  it('PENGUJIAN NAIK: popup muncul setelah titik tercentang terakhir disimpan', async () => {
    await reachReadyTwoPoints();
    fireEvent.click(document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement);

    await saveAtMeter(5);
    // Titik 5 masih ada titik berikutnya (6) → popup selesai BELUM muncul.
    expect(document.getElementById('modal-sequence-complete')).toBeNull();

    await saveAtMeter(6);
    // Titik terakhir disimpan → popup selesai muncul dengan jumlah titik.
    expect(document.getElementById('modal-sequence-complete')).not.toBeNull();
    expect(screen.getByText('PENGUJIAN NAIK SELESAI')).toBeTruthy();
    expect(screen.getByText(/2 titik uji/)).toBeTruthy();

    // Tombol Mengerti menutup popup.
    fireEvent.click(document.getElementById('btn-sequence-complete-close') as HTMLButtonElement);
    expect(document.getElementById('modal-sequence-complete')).toBeNull();
  });

  it('PENGUJIAN TURUN: popup muncul setelah titik tercentang terakhir disimpan', async () => {
    await reachReadyTwoPoints();
    fireEvent.click(document.getElementById('btn-toolbar-uji-turun') as HTMLButtonElement);

    await saveAtMeter(6);
    expect(document.getElementById('modal-sequence-complete')).toBeNull();

    await saveAtMeter(5);
    expect(document.getElementById('modal-sequence-complete')).not.toBeNull();
    expect(screen.getByText('PENGUJIAN TURUN SELESAI')).toBeTruthy();
  });

  it('TIDAK muncul kalau titik terakhir di-Batal (bukan Simpan)', async () => {
    await reachReadyTwoPoints();
    fireEvent.click(document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement);

    await saveAtMeter(5);

    // Titik 6 (terakhir): tutup popup tanpa menyimpan → sekuens berakhir, tanpa popup selesai.
    await act(async () => {
      emitRx('POS_DONE:6000');
      vi.advanceTimersByTime(0);
    });
    await act(async () => {
      fireEvent.click(document.getElementById('btn-measurement-close') as HTMLButtonElement);
    });

    expect(document.getElementById('modal-sequence-complete')).toBeNull();
    expect(screen.queryByText('PENGUJIAN NAIK SELESAI')).toBeNull();
  });

  it('PENGUJIAN TURUN tepat setelah NAIK selesai: motor TIDAK digerakkan di titik awal, popup nilai langsung terbuka', async () => {
    await reachReadyTwoPoints();
    // Pengujian Naik dua titik (5 lalu 6). Setelah titik 6 disimpan, motor fisik
    // berhenti di 6 m dan popup selesai muncul.
    fireEvent.click(document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement);
    await saveAtMeter(5);
    await saveAtMeter(6);
    expect(document.getElementById('modal-sequence-complete')).not.toBeNull();
    fireEvent.click(document.getElementById('btn-sequence-complete-close') as HTMLButtonElement);

    // Bersihkan jejak panggilan supaya hanya perintah SETELAH ini yang diperiksa.
    const sendMock = window.desktopApp!.sendHardware as unknown as ReturnType<typeof vi.fn>;
    sendMock.mockClear();

    // Titik awal Pengujian Turun = 6 m, yaitu posisi motor sekarang.
    fireEvent.click(document.getElementById('btn-toolbar-uji-turun') as HTMLButtonElement);
    await act(async () => {
      vi.advanceTimersByTime(0);
    });

    // 1) Popup input nilai langsung terbuka TANPA menyuntik POS_DONE.
    expect(document.getElementById('input-measurement-value')).not.toBeNull();
    // 2) Tidak ada perintah gerak ke titik awal yang dikirim ke firmware.
    const sentPackets = sendMock.mock.calls.map((call) => String(call[0]));
    expect(sentPackets).not.toContain('@6000');
  });
});

// ===== ATG-5.0: KETIKAN KEDUA — acuan rotasi + sensor A0 =====
// Firmware mengirim dua pesan berurutan tiap kali motor berhenti di satu titik:
//   ARRIVE:OK        → jarak rotasi cocok DAN sensor A0 HIGH di atas plat
//   ARRIVE:OFF_POINT → acuan rotasi tercapai tapi A0 tidak mengonfirmasi, jadi
//                      motor berhenti meleset dari target
//   POS_DONE:<mm>    → penanda berhenti fisik (sama seperti sebelumnya)
//
// Yang diuji di sini: popup hanya muncul setelah POS_DONE (bukan saat ARRIVE),
// dan status OFF_POINT mengubah isi popup menjadi peringatan dua pilihan.
describe('App — kedatangan di luar titik (ARRIVE:OFF_POINT)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installDesktopBridge();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  // Bawa aplikasi ke kondisi siap: terhubung, sudah HOME, sudah ZERO, dan hanya
  // titik 5 + 6 yang dicentang supaya skrip bisa memeriksa dua langkah.
  const reachReadyState = async () => {
    render(<App />);
    await connectViaHeader();
    fireEvent.click(document.getElementById('btn-toolbar-home') as HTMLButtonElement);
    await act(async () => {
      emitRx('HOME_DONE');
    });
    fireEvent.click(document.getElementById('btn-toolbar-zero') as HTMLButtonElement);
    await act(async () => {
      emitRx('ZERO_DONE');
    });
    for (let m = 7; m <= 17; m++) {
      fireEvent.click(document.getElementById(`chk-point-${m}`) as HTMLInputElement);
    }
  };

  it('ARRIVE:OK tidak memunculkan peringatan meleset', async () => {
    await reachReadyState();

    // Batasi ke titik 5 saja supaya sekuens berhenti setelah satu langkah.
    fireEvent.click(document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement);

    await act(async () => {
      emitRx('ARRIVE:OK;POS=9970;TARGET=5000;DELTA=-30;SENDP=9970');
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });

    const modal = document.getElementById('modal-measurement') as HTMLElement;
    expect(modal).not.toBeNull();
    expect(document.getElementById('lbl-measurement-offpoint')).toBeNull();
    expect(document.getElementById('btn-measurement-skip')).toBeNull();
    // Label tombol tetap seperti semula saat kedatangan terkonfirmasi.
    expect((document.getElementById('btn-measurement-save') as HTMLButtonElement).textContent)
      .toContain('Simpan');
  });

  it('ARRIVE:OFF_POINT memunculkan peringatan dan pilihan Lewati Titik', async () => {
    await reachReadyState();

    fireEvent.click(document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement);

    // Motor berhenti 2,9 cm MELEWATI target 5 m (sensor A0 tidak mengonfirmasi).
    await act(async () => {
      emitRx('ARRIVE:OFF_POINT;POS=5029;TARGET=5000;DELTA=29;SENSOR=FAIL');
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });

    const banner = document.getElementById('lbl-measurement-offpoint');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain('meleset 2.9 cm');
    expect(document.getElementById('btn-measurement-skip')).not.toBeNull();
    expect((document.getElementById('btn-measurement-save') as HTMLButtonElement).textContent)
      .toContain('Isi Nilai & Simpan');
  });

  it('popup tetap dibuka meski hanya ada POS_DONE tanpa ARRIVE (firmware lama)', async () => {
    // Kompatibilitas: firmware yang belum mengirim ARRIVE: harus tetap berfungsi
    // persis seperti sebelumnya — popup normal, tanpa peringatan mengada-ada.
    await reachReadyState();

    fireEvent.click(document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement);

    await act(async () => {
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });

    expect(document.getElementById('modal-measurement')).not.toBeNull();
    expect(document.getElementById('lbl-measurement-offpoint')).toBeNull();
    // Firmware lama tidak punya koreksi, jadi tidak ada tombolnya.
    expect(document.getElementById('panel-koreksi')).toBeNull();
  });

  it('melewati titik TIDAK menyimpan nilai, dan motor lanjut ke titik berikutnya', async () => {
    await reachReadyState();

    fireEvent.click(document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement);

    // Titik 5 meleset → operator memilih Lewati Titik.
    await act(async () => {
      emitRx('ARRIVE:OFF_POINT;POS=5029;TARGET=5000;DELTA=29;SENSOR=FAIL');
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });
    fireEvent.change(document.getElementById('input-measurement-value') as HTMLInputElement, {
      target: { value: '5000' }
    });
    await act(async () => {
      fireEvent.click(document.getElementById('btn-measurement-skip') as HTMLButtonElement);
    });

    // Nilai yang diketik TIDAK boleh ikut tersimpan di tabel. Mode awal adalah
    // KALIBRASI, jadi applySequenceMeasurement menulis ke kolom Std Naik — yang
    // ditampilkan lewat input "ALG DISK SEBELUM" pada baris titik 5. Nilai
    // awal baris adalah "0", jadi setelah "Lewati Titik" harus tetap "0".
    const stdNaik5 = document.getElementById('input-alg-disk-sblm-5') as HTMLInputElement;
    expect(stdNaik5.value.trim()).toBe('0.000');

    // Motor harus lanjut ke titik 6, membuka popup lagi untuk titik tersebut.
    await act(async () => {
      emitRx('ARRIVE:OK;POS=5970;TARGET=6000;DELTA=-30;SENDP=5970');
      emitRx('POS_DONE:6000');
      vi.advanceTimersByTime(0);
    });
    const modal = document.getElementById('modal-measurement') as HTMLElement;
    expect(modal).not.toBeNull();
    expect(modal.textContent).toMatch(/Titik\s+6\s+m/);
  });

  it('nilai tetap bisa diisi dan disimpan saat motor meleset (pilihan operator)', async () => {
    await reachReadyState();

    fireEvent.click(document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement);

    await act(async () => {
      emitRx('ARRIVE:OFF_POINT;POS=4970;TARGET=5000;DELTA=-30;SENSOR=FAIL');
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });
    expect(document.getElementById('lbl-measurement-offpoint')?.textContent).toContain('kurang 3.0 cm');

    fireEvent.change(document.getElementById('input-measurement-value') as HTMLInputElement, {
      target: { value: '5000.000' }
    });
    await act(async () => {
      fireEvent.click(document.getElementById('btn-measurement-save') as HTMLButtonElement);
    });

    // Nilai TIDAK boleh hilang — operator tetap boleh mencatatnya. Mode awal
    // KALIBRASI → nilai ditulis ke kolom Std Naik (input "ALG DISK SEBELUM").
    const stdNaik5 = document.getElementById('input-alg-disk-sblm-5') as HTMLInputElement;
    expect(stdNaik5.value.trim()).toBe('5000.000');
  });

  it('status meleset titik sebelumnya TIDAK bocor ke popup titik berikutnya', async () => {
    // Kalau motor berhenti tanpa ARRIVE: (mis. E-STOP di tengah jalan), popup
    // titik berikutnya harus normal — bukan menampilkan meleset dari titik lalu.
    await reachReadyState();

    fireEvent.click(document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement);

    await act(async () => {
      emitRx('ARRIVE:OFF_POINT;POS=5029;TARGET=5000;DELTA=29;SENSOR=FAIL');
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });
    fireEvent.click(document.getElementById('btn-measurement-skip') as HTMLButtonElement);

    // Titik 6: firmware hanya mengirim POS_DONE, tanpa ARRIVE:.
    await act(async () => {
      emitRx('POS_DONE:6000');
      vi.advanceTimersByTime(0);
    });
    expect(document.getElementById('modal-measurement')).not.toBeNull();
    expect(document.getElementById('lbl-measurement-offpoint')).toBeNull();
  });
});


// ===== ATG-6.0 — KOREKSI JARAK MANUAL (maju / mundur) =====================
describe('App — koreksi jarak manual', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installDesktopBridge();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const panel = () => document.getElementById('panel-koreksi');
  const maju = () => document.getElementById('btn-koreksi-maju') as HTMLButtonElement;
  const mundur = () => document.getElementById('btn-koreksi-mundur') as HTMLButtonElement;
  const sisa = () => document.getElementById('lbl-koreksi-sisa');
  const tidakDidukung = () => document.getElementById('lbl-koreksi-tidak-didukung');

  /** Balasan ping firmware ATG-6.0 = jabat tangan yang menyatakan mendukung. */
  const JABAT_TANGAN_60 = 'OK;FW=6.0;KOREKSI=1;STEP=1;MAX=100';
  /** Balasan ping firmware lama: "OK" polos, tanpa informasi kapabilitas. */
  const JABAT_TANGAN_LAMA = 'OK';

  /** Sampaikan jabat tangan tanpa mengubah alur di bawah. */
  const jabatTangan = async (pesan: string = JABAT_TANGAN_60) => {
    await act(async () => {
      emitRx(pesan);
    });
  };

  /** Bawa aplikasi ke popup OFF_POINT di titik 5 m. */
  const reachOffPoint = async (handshake: string | null = JABAT_TANGAN_60) => {
    render(<App />);
    await connectViaHeader();
    if (handshake !== null) await jabatTangan(handshake);
    fireEvent.click(document.getElementById('btn-toolbar-home') as HTMLButtonElement);
    await act(async () => { emitRx('HOME_DONE'); });
    fireEvent.click(document.getElementById('btn-toolbar-zero') as HTMLButtonElement);
    await act(async () => { emitRx('ZERO_DONE'); });
    // Mulai dari 7, bukan 6: titik 5 dan 6 sudah tercentang bawaan, jadi
    // mengeklik 6 akan MENONDEKANKAN — bukan mencentang — dan sekuens pun
    // berhenti setelah titik 5 tanpa membuka popup kedua.
    for (let m = 7; m <= 17; m++) {
      fireEvent.click(document.getElementById(`chk-point-${m}`) as HTMLInputElement);
    }
    fireEvent.click(document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement);
    await act(async () => {
      emitRx('ARRIVE:OFF_POINT;POS=5029;TARGET=5000;DELTA=29;SENSOR=FAIL');
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });
  };

  it('tombol koreksi muncul di popup saat motor meleset', async () => {
    await reachOffPoint();
    expect(document.getElementById('lbl-measurement-offpoint')).not.toBeNull();
    expect(panel()).not.toBeNull();
    expect(maju()).not.toBeNull();
    expect(mundur()).not.toBeNull();
    // Jatah penuh saat popup baru dibuka.
    expect(sisa()?.textContent).toContain('100 mm');
  });

  it('tidak ada tombol koreksi saat kedatangan terkonfirmasi (tidak ada yang dikoreksi)', async () => {
    render(<App />);
    await connectViaHeader();
    fireEvent.click(document.getElementById('btn-toolbar-home') as HTMLButtonElement);
    await act(async () => { emitRx('HOME_DONE'); });
    fireEvent.click(document.getElementById('btn-toolbar-zero') as HTMLButtonElement);
    await act(async () => { emitRx('ZERO_DONE'); });
    for (let m = 6; m <= 17; m++) {
      fireEvent.click(document.getElementById(`chk-point-${m}`) as HTMLInputElement);
    }
    fireEvent.click(document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement);
    await act(async () => {
      emitRx('ARRIVE:OK;POS=5000;TARGET=5000;DELTA=0;SENDP=5000');
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });
    expect(document.getElementById('modal-measurement')).not.toBeNull();
    expect(document.getElementById('lbl-measurement-offpoint')).toBeNull();
    expect(panel()).toBeNull();
  });

  it('klik Maju mengirim @+1 ke hardware', async () => {
    await reachOffPoint();
    const sent = window.desktopApp.sendHardware as unknown as ReturnType<typeof vi.fn>;
    sent.mockClear();
    fireEvent.click(maju());
    // Kecocokan PERSIS, bukan stringContaining('@+1'): '@+1' adalah prefiks
    // dari '@+10', jadi kecocokan lembut akan lolos walau langkahnya salah.
    expect(sent).toHaveBeenCalledWith('@+1');
  });

  it('klik Mundur mengirim @-1 ke hardware', async () => {
    await reachOffPoint();
    const sent = window.desktopApp.sendHardware as unknown as ReturnType<typeof vi.fn>;
    sent.mockClear();
    fireEvent.click(mundur());
    expect(sent).toHaveBeenCalledWith('@-1');
  });

  it('balasan KOREKSI memperbarui sisa jatah di popup', async () => {
    await reachOffPoint();
    await act(async () => {
      emitRx('KOREKSI:OFF_POINT;POS=5019;TARGET=5000;DELTA=19;USED=10;LEFT=90');
    });
    expect(sisa()?.textContent).toContain('90 mm');
    // Peringatan masih tampil karena belum masuk toleransi.
    expect(document.getElementById('lbl-measurement-offpoint')?.textContent).toContain('meleset 1.9 cm');
  });

  it('koreksi yang masuk toleransi menghapus peringatan tapi popup & tombol tetap ada', async () => {
    await reachOffPoint();
    await act(async () => {
      emitRx('KOREKSI:OK;POS=5001;TARGET=5000;DELTA=1;USED=30;LEFT=70');
    });
    // Peringatan hilang...
    expect(document.getElementById('lbl-measurement-offpoint')).toBeNull();
    // ...tapi popup TETAP terbuka untuk operator mengisi nilai...
    expect(document.getElementById('modal-measurement')).not.toBeNull();
    expect(document.getElementById('input-measurement-value')).not.toBeNull();
    // ...dan tombol koreksi masih ada untuk sisa jatah.
    expect(panel()).not.toBeNull();
    expect(maju().disabled).toBe(false);
    expect(sisa()?.textContent).toContain('70 mm');
  });

  it('peringatan kembali muncul kalau koreksi belum cukup', async () => {
    await reachOffPoint();
    await act(async () => {
      emitRx('KOREKSI:OK;POS=5001;TARGET=5000;DELTA=1;USED=30;LEFT=70');
    });
    expect(document.getElementById('lbl-measurement-offpoint')).toBeNull();
    await act(async () => {
      emitRx('KOREKSI:OFF_POINT;POS=5011;TARGET=5000;DELTA=11;USED=20;LEFT=80');
    });
    expect(document.getElementById('lbl-measurement-offpoint')?.textContent).toContain('meleset 1.1 cm');
  });

  it('KOREKSI tidak memajukan sekuens — popup tetap di titik yang sama', async () => {
    await reachOffPoint();
    await act(async () => {
      emitRx('KOREKSI:OK;POS=5001;TARGET=5000;DELTA=1;USED=30;LEFT=70');
    });
    // Popup harus masih menunjuk titik 5 m, bukan sudah lompat ke titik 6 m.
    const header = document.getElementById('modal-measurement')?.textContent ?? '';
    expect(header).toContain('Titik 5 m');
  });

  it('jatah habis: tombol mati dan alasannya ditampilkan', async () => {
    await reachOffPoint();
    await act(async () => {
      emitRx('KOREKSI:LIMIT;USED=100;LEFT=0');
    });
    expect(maju().disabled).toBe(true);
    expect(mundur().disabled).toBe(true);
    expect(sisa()?.textContent).toMatch(/habis/);
  });

  it('jatah habis: klik berikutnya tidak mengirim perintah ke hardware', async () => {
    await reachOffPoint();
    await act(async () => {
      emitRx('KOREKSI:LIMIT;USED=100;LEFT=0');
    });
    const sent = window.desktopApp.sendHardware as unknown as ReturnType<typeof vi.fn>;
    sent.mockClear();
    fireEvent.click(maju());
    expect(sent).not.toHaveBeenCalled();
  });

  it('penolakan firmware ditampilkan sebagai alasan, posisi tidak dikarang', async () => {
    await reachOffPoint();
    const before = posisiPilar();
    await act(async () => {
      emitRx('KOREKSI:END_LIMIT;USED=40;LEFT=60');
    });
    expect(document.getElementById('lbl-koreksi-notice')?.textContent).toMatch(/ujung rel/);
    // Posisi TIDAK berubah: firmware menolak, motor tidak bergerak.
    expect(posisiPilar()).toBe(before);
    // Sisa jatah tetap terpakai dan panel masih hidup.
    expect(sisa()?.textContent).toContain('60 mm');
  });

  it('klik ganda dikunci: perintah kedua tidak terkirim sebelum balasan pertama', async () => {
    await reachOffPoint();
    const sent = window.desktopApp.sendHardware as unknown as ReturnType<typeof vi.fn>;
    sent.mockClear();
    fireEvent.click(maju());
    // Sambil menunggu balasan, tombol terkunci: klik kedua tidak boleh
    // mengirim '@+1' lagi yang akan memakai dua kali jatah sekaligus.
    expect(maju().disabled).toBe(true);
    fireEvent.click(maju());
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('balasan koreksi yang tak dikenal diabaikan tanpa merusak popup', async () => {
    await reachOffPoint();
    const sentBefore = (window.desktopApp.sendHardware as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    await act(async () => {
      // Firmware lama / tidak mendukung: teks setelah KOREKSI: tidak dikenal.
      emitRx('KOREKSI:APA_SAJ;USED=10;LEFT=90');
    });
    // Tidak ada perintah baru = sekuens tidak bergerak maju sendiri.
    expect((window.desktopApp.sendHardware as unknown as ReturnType<typeof vi.fn>).mock.calls.length)
      .toBe(sentBefore);
    // Panel tetap menampilkan sisa jatah terakhir yang sah.
    expect(panel()).not.toBeNull();
  });

  // ===== ATG-6.0: JABAT TANGAN KAPABILITAS =============================
  // Ini pengaman, bukan tambahan fitur: "@+1" BENTUR dengan "@<mm>"
  // (posisi absolut). Firmware lama membacanya sebagai "ke 1 mm" = 0,0 m lalu
  // MELAJU motor ke ujung bawah rel, karena koordinat luar rel tidak pernah
  // dijaga di sana. Jadi aplikasi tidak boleh mengirim perintah koreksi ke
  // firmware yang tidak menyatakan mendukungnya.

  it('firmware lama (OK polos) = koreksi tidak didukung, tombol mati + alasannya disebut', async () => {
    await reachOffPoint(JABAT_TANGAN_LAMA);
    expect(maju().disabled).toBe(true);
    expect(mundur().disabled).toBe(true);
    // Alasannya harus eksplisit — bukan tombol mati tanpa penjelasan.
    expect(tidakDidukung()?.textContent).toContain('tidak mendukung');
  });

  it('firmware lama = TIDAK PERNAH mengirim @+1/@-1 walau tombol diklik paksa', async () => {
    await reachOffPoint(JABAT_TANGAN_LAMA);
    const mock = window.desktopApp.sendHardware as unknown as ReturnType<typeof vi.fn>;
    const before = mock.mock.calls.length;
    // Tombol disabled, jadi klik normal tidak jalan. Klik paksa ini yang diuji:
    // lapis pengaman di handleJog harus menahan walau UI lolos.
    fireEvent.click(maju());
    fireEvent.click(mundur());
    expect(mock.mock.calls.length).toBe(before);
    // Bukan sekadar "jumlah paket tidak bertambah": yang dilarang keras adalah
    // perintah KOREKSI ('@+'/'@-') ke firmware lama. Perintah '@<mm>' untuk
    // pindah titik uji memang sah dan selalu dikirim saat mencapai titik ini,
    // jadi yang dicek khusus bentuk bertanda tanda ini.
    expect(
      mock.mock.calls.some(
        ([p]) => typeof p === 'string' && (p.startsWith('@+') || p.startsWith('@-'))
      )
    ).toBe(false);
  });

  it('belum ada balasan ping = tombol mati (default aman, bukan nanti di-klik-dan-kehancuran)', async () => {
    await reachOffPoint(null);
    expect(maju().disabled).toBe(true);
    expect(mundur().disabled).toBe(true);
  });

  it('jabat tangan KOREKSI=1 menghidupkan tombol', async () => {
    await reachOffPoint(JABAT_TANGAN_60);
    expect(tidakDidukung()).toBeNull();
    expect(maju().disabled).toBe(false);
    expect(mundur().disabled).toBe(false);
  });

  it('KOREKSI=0 dianggap tidak mendukung meski firmware lain punya field', async () => {
    await reachOffPoint('OK;FW=9.9;KOREKSI=0;STEP=1;MAX=100');
    expect(maju().disabled).toBe(true);
    expect(tidakDidukung()).not.toBeNull();
  });

  it('jabat tangan yang berhasil tidak dibatalkan oleh balasan "OK" polos berikutnya', async () => {
    // Keyword "firmware lama sempat terhubung" tidak boleh memunculkan
    // kembali panel "tidak didukung" di tengah pengujian yang sedang jalan.
    await reachOffPoint(JABAT_TANGAN_60);
    await act(async () => {
      emitRx(JABAT_TANGAN_LAMA);
    });
    expect(maju().disabled).toBe(false);
    expect(tidakDidukung()).toBeNull();
  });

  it('nilai KOREKSI selain "1" tidak pernah dianggap mendukung', async () => {
    for (const nilai of ['0', 'ya', 'TRUE', '', '2']) {
      cleanup();
      await reachOffPoint(`OK;FW=6.0;KOREKSI=${nilai};STEP=1;MAX=100`);
      expect(maju().disabled, `KOREKSI=${nilai} harus dianggap tidak mendukung`).toBe(true);
    }
  });

  // ===== ATG-6.0: TIMEOUT BALASAN =======================================

  it('balasan yang hilang tidak mengunci tombol selamanya', async () => {
    await reachOffPoint(JABAT_TANGAN_60);
    fireEvent.click(maju());
    // Tidak ada balasan KOREKSI: sama sekali — simulasi paket UDP hilang atau
    // board mati di tengah gerakan.
    expect(maju().disabled).toBe(true);
    expect(document.getElementById('lbl-koreksi-sisa')?.textContent).toContain('Menggeser pillar');
    await act(async () => {
      vi.advanceTimersByTime(9000);
    });
    // Tombol hidup kembali, dan alasannya disebut sebagai jaring pengaman —
    // bukan sebagai penolakan firmware.
    expect(maju().disabled).toBe(false);
    expect(document.getElementById('lbl-koreksi-timeout')).not.toBeNull();
  });

  it('setelah timeout, klik berikutnya tetap terkirim (operator bisa mengulang)', async () => {
    await reachOffPoint(JABAT_TANGAN_60);
    fireEvent.click(maju());
    await act(async () => {
      vi.advanceTimersByTime(9000);
    });
    const before = (window.desktopApp.sendHardware as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    fireEvent.click(maju());
    const after = (window.desktopApp.sendHardware as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(after).toBe(before + 1);
  });

  it('timeout TIDAK mengarang posisi: sisa jatah tetap yang terakhir diketahui firmware', async () => {
    await reachOffPoint(JABAT_TANGAN_60);
    fireEvent.click(maju());
    await act(async () => {
      emitRx('KOREKSI:OK;POS=5001;TARGET=5000;DELTA=1;USED=30;LEFT=70');
    });
    expect(sisa()?.textContent).toContain('70 mm');
    fireEvent.click(maju());
    await act(async () => {
      vi.advanceTimersByTime(9000);
    });
    // Balasan kedua hilang, jadi jatah yang tampil harus tetap 70 mm — bukan
    // dikurangi lagi di tebakan lokal.
    expect(sisa()?.textContent).toContain('70 mm');
  });

  it('balasan yang tiba sebelum timeout mematikan jaring pengaman', async () => {
    await reachOffPoint(JABAT_TANGAN_60);
    fireEvent.click(maju());
    await act(async () => {
      vi.advanceTimersByTime(3000);
      emitRx('KOREKSI:OK;POS=5011;TARGET=5000;DELTA=11;USED=10;LEFT=90');
    });
    await act(async () => {
      vi.advanceTimersByTime(9000);
    });
    // Tidak ada pesan timeout untuk balasan yang sebenarnya sudah sampai.
    expect(document.getElementById('lbl-koreksi-timeout')).toBeNull();
    expect(sisa()?.textContent).toContain('90 mm');
  });

  it('timeout tidak muncul kalau popup ditutup (tidak ada panel sama sekali)', async () => {
    await reachOffPoint(JABAT_TANGAN_60);
    fireEvent.click(maju());
    await act(async () => {
      vi.advanceTimersByTime(9000);
    });
    fireEvent.click(document.getElementById('btn-measurement-skip') as HTMLButtonElement);
    await act(async () => {
      vi.advanceTimersByTime(9000);
    });
    expect(document.getElementById('lbl-koreksi-timeout')).toBeNull();
  });

  it('popup koreksi berikutnya tetap punya jaring pengaman, lewat SEMUA jalur tutup', async () => {
    // Ini yang hilang kalau flag timeout tidak ditolak di jalur tutup: titik
    // pertama selesai normal, tapi setiap titik berikutnya kehilangan jaring
    // pengaman — dan yang hilang justru titik kedua, ketiga, dst, yaitu
    // bagian panjang pengujian yang tidak ada seorang pun yang mengawasi.
    //
    // Ketiga pilihan operator diuji, bukan cuma "Lewati Titik". Ketiganya
    // menutup popup lalu melanjutkan sekuens, jadi ketiganya bisa membuka
    // popup koreksi berikutnya. Kalau hanya satu yang diuji, dua jalur
    // lainnya bisa ditembus tanpa satu pun test gagal.
    const jalurTutup: { nama: string; klik: () => Promise<void> }[] = [
      {
        nama: 'Lewati Titik',
        klik: async () => {
          await act(async () => {
            fireEvent.click(document.getElementById('btn-measurement-skip') as HTMLButtonElement);
          });
        }
      },
      {
        nama: 'Isi Nilai & Simpan',
        klik: async () => {
          fireEvent.change(document.getElementById('input-measurement-value') as HTMLInputElement, {
            target: { value: '5029' }
          });
          await act(async () => {
            fireEvent.click(document.getElementById('btn-measurement-save') as HTMLButtonElement);
          });
        }
      },
      {
        nama: 'tombol tutup (X)',
        klik: async () => {
          await act(async () => {
            fireEvent.click(document.getElementById('btn-measurement-close') as HTMLButtonElement);
          });
        }
      }
    ];

    for (const { nama, klik } of jalurTutup) {
      cleanup();
      await reachOffPoint(JABAT_TANGAN_60);
      fireEvent.click(maju());
      await act(async () => {
        vi.advanceTimersByTime(9000);
      });
      expect(document.getElementById('lbl-koreksi-timeout'), `setelah timeout sebelum ${nama}`).not.toBeNull();

      await klik();

      // Klik dan balasan harus di act terpisah: advanceSequence menjadwalkan
      // perintah berikutnya lewat timer, jadi balasan yang dikirim di act yang
      // sama akan datang sebelum perintah benar-benar terkirim.
      await act(async () => {
        emitRx('ARRIVE:OFF_POINT;POS=6029;TARGET=6000;DELTA=29;SENSOR=FAIL');
        emitRx('POS_DONE:6000');
        vi.advanceTimersByTime(0);
      });
      expect(panel(), `popup koreksi harus terbuka lagi setelah ${nama}`).not.toBeNull();
      // Popup baru tidak boleh mewarisi pesan timeout dari popup lama.
      expect(document.getElementById('lbl-koreksi-timeout'),
        `popup baru setelah ${nama} mewarisi pesan timeout`).toBeNull();

      fireEvent.click(maju());
      await act(async () => {
        vi.advanceTimersByTime(9000);
      });
      expect(document.getElementById('lbl-koreksi-timeout'),
        `popup kedua setelah ${nama} tidak punya jaring pengaman`).not.toBeNull();
    }
  });

  it('popup tidak berganti titik di tengah jalan (satu-satunya jalan menutup tetap aksi operator)', async () => {
    await reachOffPoint(JABAT_TANGAN_60);
    fireEvent.click(maju());
    await act(async () => { vi.advanceTimersByTime(9000); });
    expect(document.getElementById('lbl-koreksi-timeout')).not.toBeNull();
    // Popup masih terbuka. Sekarang firmware mengirim POS_DONE untuk titik lain.
    await act(async () => {
      emitRx('ARRIVE:OFF_POINT;POS=7029;TARGET=7000;DELTA=29;SENSOR=FAIL');
      emitRx('POS_DONE:7000');
      vi.advanceTimersByTime(0);
    });
    // Popup TIDAK berganti titik di tengah jalan: tetap di titik 5 m, jadi
    // satu-satunya jalan menutup popup tetap adalah aksi operator.
    const m = document.getElementById('modal-measurement');
    expect(m?.textContent).toMatch(/Titik\s+5\s+m/);
  });
});

// ===== KOREKSI SENIOR: POSISI PILAR TIDAK DIASUMSI =====
// Saat aplikasi pertama kali dibuka posisi pilar tidak diketahui, sehingga saat
// operator menekan HOME (atau ZERO) tidak boleh ada animasi maupun angka posisi.
// Posisi pilar baru ditampilkan setelah firmware benar-benar melaporkan sensor
// A1 terpicu (HOME_DONE → 17,7 m di ujung rel, ZERO_DONE → 4,7 m).
describe('App — koreksi senior: posisi pillar hanya tampil setelah sensor A1', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installDesktopBridge();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('saat baru dibuka, posisi pillar belum diketahui dan tidak ada angka posisi', async () => {
    render(<App />);
    await connectViaHeader();

    // Tidak ada chip posisi sama sekali…
    expect(posisiPilar()).toBeNull();
    // …dan yang tampil adalah keterangan bahwa posisinya belum diketahui.
    expect(posisiBelumDiketahui()).toContain('Posisi pillar belum diketahui');
  });

  it('saat HOME ditekan: tidak ada animasi posisi, hanya teks "Mencari sensor HOME…"', async () => {
    render(<App />);
    await connectViaHeader();

    fireEvent.click(document.getElementById('btn-toolbar-home') as HTMLButtonElement);
    await act(async () => {});

    // Pilar disembunyikan + angka posisi tidak muncul.
    expect(posisiPilar()).toBeNull();
    expect(posisiBelumDiketahui()).toContain('Mencari sensor HOME…');
    // Tombol terkunci & berlabel "Mencari sensor…" (perintah '+' tidak dobel).
    expect((document.getElementById('btn-toolbar-home') as HTMLButtonElement).disabled).toBe(true);
    expect(document.getElementById('btn-toolbar-home')?.textContent).toContain('Mencari sensor');
    // Chip status toolbar jujur: sedang mencari sensor.
    expect(document.getElementById('lbl-mencari-sensor')?.textContent).toContain('Mencari sensor HOME…');
    // Status bar juga jujur: SEARCHING, bukan MOVING dengan angka posisi.
    expect(screen.getByText(/SEARCHING HOME \(posisi \?\)/)).toBeTruthy();

    // SIMULASI HARUS MATI: majukan waktu jauh — posisi tidak boleh "bergerak"
    // sendiri dari angka 0,000 m menuju 17 m.
    await act(async () => {
      vi.advanceTimersByTime(10000);
    });
    expect(posisiPilar()).toBeNull();
    expect(screen.queryByText(/17\.000m/)).toBeNull();
  });

  it('setelah HOME_DONE (sensor A1 ujung 17 m) posisi pillar muncul di ujung rel', async () => {
    render(<App />);
    await connectViaHeader();

    fireEvent.click(document.getElementById('btn-toolbar-home') as HTMLButtonElement);
    await act(async () => {
      emitRx('HOME_DONE');
    });

    // Baru sekarang posisi parkir HOME 17.700 m ditampilkan (13,0 m rel fisik
    // + offset 4.700 mm skala-label), dan pencarian selesai.
    expect(posisiPilar()).toContain('MOTOR: 17.700m');
    expect(posisiBelumDiketahui()).toBeNull();
    // Tombol HOME normal lagi; tombol ZERO terbuka; PENGUJIAN masih terkunci.
    expect((document.getElementById('btn-toolbar-home') as HTMLButtonElement).disabled).toBe(false);
    expect(document.getElementById('btn-toolbar-home')?.textContent).toContain('HOME (17m)');
    expect((document.getElementById('btn-toolbar-zero') as HTMLButtonElement).disabled).toBe(false);
    expect((document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement).disabled).toBe(true);
    // Indikator limit A1 ujung atas menyala.
    expect(screen.getByText('Limit Atas (Home)').className).toContain('text-emerald-400');
  });

  it('saat ZERO ditekan posisi juga disembunyikan, lalu muncul di 4,7 m setelah ZERO_DONE', async () => {
    render(<App />);
    await connectViaHeader();

    fireEvent.click(document.getElementById('btn-toolbar-home') as HTMLButtonElement);
    await act(async () => {
      emitRx('HOME_DONE');
    });
    expect(posisiPilar()).toContain('MOTOR: 17.700m');

    fireEvent.click(document.getElementById('btn-toolbar-zero') as HTMLButtonElement);
    await act(async () => {});
    //ENCARI sensor ZERO → posisi tidak boleh ditampilkan (pillar 17,700 m
    // tidak boleh "bergerak" sendiri menuju 4,700 m).
    expect(posisiPilar()).toBeNull();
    expect(posisiBelumDiketahui()).toContain('Mencari sensor ZERO…');

    await act(async () => {
      vi.advanceTimersByTime(10000);
    });
    expect(posisiPilar()).toBeNull();

    await act(async () => {
      emitRx('ZERO_DONE');
    });
    // Firmware membalas ZERO_DONE pada koordinat skala-label 4700 → posisi
    // tampil di 4,7 m (bukan 0), sesuai marker "Limit Bawah (Zero)" di rel.
    expect(posisiPilar()).toContain('MOTOR: 4.700m');
    // Indikator Limit Bawah harus menyala — ini yang mengunci ambang sensor
    // agar tidak lagi memakai angka era lama (5.0).
    expect(screen.getByText('Limit Bawah (Zero)').className).toContain('text-amber-400');
    expect((document.getElementById('btn-toolbar-uji-naik') as HTMLButtonElement).disabled).toBe(false);
    expect((document.getElementById('btn-toolbar-uji-turun') as HTMLButtonElement).disabled).toBe(false);
  });

  // ===== KUNCI GEOMETRI: ambang indikator limit =====
  // Plat uji berada DI ANTARA dua limit A1: plat 5 m berdiri 300 mm di depan
  // limit bawah (4,7 m), plat 17 m berdiri 700 mm di belakang limit atas
  // (17,7 m). Jadi saat pilar sedang di salah satu plat, indikator limit
  // yang PALING DEKAT harus padam.
  //
  // Kode lama menyalakan keduanya di plat (Math.abs(pos - 5.0) < 0.1 dan
  // pos >= 16.9), jadi test ini gagal pada kode lama dan lulus pada kode baru.
  it('di plat 5 m dan plat 17 m indikator limit terdekat harus padam', async () => {
    render(<App />);
    await connectViaHeader();

    fireEvent.click(document.getElementById('btn-toolbar-home') as HTMLButtonElement);
    await act(async () => {
      emitRx('HOME_DONE');
    });
    fireEvent.click(document.getElementById('btn-toolbar-zero') as HTMLButtonElement);
    await act(async () => {
      emitRx('ZERO_DONE');
    });

    // --- Gerak naik ke plat 5 m (300 mm di depan limit bawah) ---
    await act(async () => {
      fireEvent.click(document.querySelector('#track-tick-5') as HTMLButtonElement);
    });
    await act(async () => {
      vi.advanceTimersByTime(10000);
    });
    expect(posisiPilar()).toContain('MOTOR: 5.000m');
    expect(screen.getByText('Limit Bawah (Zero)').className).not.toContain('text-amber-400');
    expect(screen.getByText('Limit Atas (Home)').className).not.toContain('text-emerald-400');

    // --- Gerak naik lagi ke plat 17 m (700 mm di belakang limit atas) ---
    await act(async () => {
      fireEvent.click(document.querySelector('#track-tick-17') as HTMLButtonElement);
    });
    await act(async () => {
      // 12 m / 0,075 m per langkah = 160 interval x 250 ms = 40.000 ms.
      // Diberi kelonggaran supayaPast di target.
      vi.advanceTimersByTime(60000);
    });
    expect(posisiPilar()).toContain('MOTOR: 17.000m');
    // 17 m bukan limit atas (17,7 m) → indikator harus padam.
    expect(screen.getByText('Limit Atas (Home)').className).not.toContain('text-emerald-400');
  });

  it('E-STOP saat mencari sensor mengembalikan tampilan ke posisi terakhir yang diketahui', async () => {
    render(<App />);
    await connectViaHeader();

    fireEvent.click(document.getElementById('btn-toolbar-home') as HTMLButtonElement);
    await act(async () => {
      emitRx('HOME_DONE');
    });
    expect(posisiPilar()).toContain('MOTOR: 17.700m');

    fireEvent.click(document.getElementById('btn-toolbar-zero') as HTMLButtonElement);
    await act(async () => {});
    expect(posisiBelumDiketahui()).toContain('Mencari sensor ZERO');

    fireEvent.click(document.getElementById('btn-emergency-stop') as HTMLButtonElement);
    await act(async () => {});

    // Tidak nyangkut di "Mencari sensor…" — kembali ke posisi terakhir (17 m).
    expect(posisiBelumDiketahui()).toBeNull();
    expect(posisiPilar()).toContain('MOTOR: 17.700m');
  });

  it('firmware menolak (NOT_HOMED) → berhenti menampilkan "Mencari sensor…"', async () => {
    render(<App />);
    await connectViaHeader();

    fireEvent.click(document.getElementById('btn-toolbar-home') as HTMLButtonElement);
    await act(async () => {});
    expect(posisiBelumDiketahui()).toContain('Mencari sensor HOME');

    await act(async () => {
      emitRx('NOT_HOMED');
    });
    expect(posisiPilar()).toBeNull();
    // Kembali ke keterangan "belum diketahui" (bukan "mencari sensor").
    expect(posisiBelumDiketahui()).toContain('Posisi pillar belum diketahui');
    fireEvent.click(document.getElementById('btn-calibration-close') as HTMLButtonElement);
  });
});
