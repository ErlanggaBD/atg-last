import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import App from './App';

// ===== ATG-6.1 — TES FITUR BARU =====
// Test ini mengunci perilaku yang diminta operator:
//  1. Menu: EVALUASI TIPE & UJI DISKRIMINASI (nama baru), BATAL (bukan PERIKSA),
//     semua angka desimal 3 angka di belakang koma.
//  2. Kalibrasi: ZERO dan HOME bisa diklik langsung saat app baru dibuka;
//     hanya PENGUJIAN NAIK/TURUN yang terkunci sampai ZERO_DONE.
//  3. Uji Diskriminasi: SATU popup berisi panel geser (dropdown arah + jarak
//     yang diketik operator + tombol Geser), tombol Simpan (popup tetap buka)
//     dan tombol "Lanjut ke titik berikutnya".
//  4. Popup "PENGUJIAN NAIK/TURUN SELESAI" muncul di akhir sekuens di SEMUA mode.
//
// Bridge desktopApp hanya tersedia di dalam Electron → install mock di sini.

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
      disconnectHardware: vi.fn(async () => ({ ok: false, connected: false, message: 'ok' })),
      sendHardware: vi.fn(async () => ({ ok: true, message: 'sent' })),
      onHardwareLog: vi.fn(
        (cb: (log: { direction: 'TX' | 'RX' | 'SYS'; payload: string; status: 'OK' | 'ERR' | 'INFO' }) => void) => {
          emitRx = (payload: string) => cb({ direction: 'RX', payload, status: 'OK' });
          return () => {};
        }
      ),
      onHardwareState: vi.fn(() => () => {})
    }
  });
}

const connectViaHeader = async () => {
  fireEvent.click(document.getElementById('btn-toggle-tcp') as HTMLButtonElement);
  await act(async () => {});
};

const btn = (id: string) => document.getElementById(id) as HTMLButtonElement;

// KALIBRASI mencentang SEMUA titik secara otomatis. Untuk menguji sekuens
// dengan titik tertentu, kosongkan dulu lalu centang titik yang diinginkan.
const selectPoints = async (meters: number[]) => {
  if ((document.getElementById('chk-point-5') as HTMLInputElement).checked) {
    fireEvent.click(document.getElementById('chk-select-all') as HTMLButtonElement);
    await act(async () => {});
  }
  for (const m of meters) {
    fireEvent.click(document.getElementById(`chk-point-${m}`) as HTMLInputElement);
  }
  await act(async () => {});
};

// Jabat tangan kapabilitas dari firmware. Tanpa field KOREKSI=1, aplikasi
// SENGAJA tidak mengirim "@+1"/"@-1" (firmware lama akan salah baca sebagai
// posisi absolut). Ini persis yang terjadi di lapangan sebelum perbaikan.
const JABAT_TANGAN = 'OK;FW=6.1;KOREKSI=1;JOG=1;STEP=1;MAX=100';

// Siapkan app: terhubung → jabat tangan → HOME_DONE → ZERO_DONE.
const reachReady = async () => {
  await connectViaHeader();
  await act(async () => {
    emitRx(JABAT_TANGAN);
  });
  await act(async () => {
    emitRx('HOME_DONE');
  });
  await act(async () => {
    emitRx('ZERO_DONE');
  });
};

describe('ATG-6.1 — nama menu, BATAL, dan desimal 3 angka', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installDesktopBridge();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('menu kiri memakai nama baru EVALUASI TIPE dan UJI DISKRIMINASI', () => {
    render(<App />);
    expect(screen.getByText('3. EVALUASI TIPE')).toBeTruthy();
    expect(screen.getByText('4. UJI DISKRIMINASI')).toBeTruthy();
    // Nama lama harus hilang.
    expect(screen.queryByText('3. EVALUASI AKURASI')).toBeNull();
    expect(screen.queryByText('4. EVALUASI DISKRIMINASI')).toBeNull();
  });

  it('klik menu UJI DISKRIMINASI benar-benar mengganti mode aktif', () => {
    render(<App />);
    fireEvent.click(document.getElementById('btn-menu-eval-diskriminasi'));
    // Chip "Mode:" di header berubah menjadi UJI DISKRIMINASI.
    const header = document.querySelector('header') as HTMLElement;
    expect(header.textContent).toContain('UJI DISKRIMINASI');
    // Menu lama tidak boleh masih jadi mode aktif.
    expect(header.textContent).not.toContain('EVALUASI AKURASI');
    expect(header.textContent).not.toContain('UJI_DISKRIMINASI');
  });

  it('label status memakai BATAL, bukan PERIKSA', () => {
    render(<App />);
    // Tidak boleh ada lagi teks PERIKSA di mana pun.
    expect(screen.queryAllByText('PERIKSA').length).toBe(0);
    expect(document.body.textContent).not.toContain('PERIKSA');
    // Status memakai LULUS / BATAL (bukan PERIKSA).
    const statuses = screen.queryAllByText('LULUS').length + screen.queryAllByText('BATAL').length;
    expect(statuses).toBeGreaterThan(0);
  });

  it('kolom deviasi memakai 3 angka desimal (toFixed(3))', () => {
    render(<App />);
    // Setiap baris titik menampilkan deviasi dengan format xxx.xxx
    const devs = screen.queryAllByText(/^-?\d+\.\d{3}$/);
    expect(devs.length).toBeGreaterThan(0);
    // Tidak boleh ada format 2 desimal lama.
    expect(screen.queryAllByText(/^-?\d+\.\d{2}$/).length).toBe(0);
  });
});

describe('ATG-6.1 — kalibrasi: ZERO & HOME bisa diklik tanpa HOME', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installDesktopBridge();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('saat terhubung, ZERO dan HOME aktif, PENGUJIAN masih terkunci', async () => {
    render(<App />);
    await connectViaHeader();
    expect(btn('btn-toolbar-zero').disabled).toBe(false);
    expect(btn('btn-toolbar-home').disabled).toBe(false);
    expect(btn('btn-toolbar-uji-naik').disabled).toBe(true);
    expect(btn('btn-toolbar-uji-turun').disabled).toBe(true);
  });

  it('setelah ZERO_DONE, PENGUJIAN NAIK dan TURUN terbuka tanpa perlu HOME', async () => {
    render(<App />);
    await connectViaHeader();
    await act(async () => {
      emitRx('ZERO_DONE');
    });
    expect(btn('btn-toolbar-uji-naik').disabled).toBe(false);
    expect(btn('btn-toolbar-uji-turun').disabled).toBe(false);
  });

  it('klik ZERO mengirim perintah "-" ke firmware (bukan perlu HOME dulu)', async () => {
    render(<App />);
    await connectViaHeader();
    const sendMock = window.desktopApp!.sendHardware as unknown as ReturnType<typeof vi.fn>;
    sendMock.mockClear();
    fireEvent.click(btn('btn-toolbar-zero'));
    await act(async () => {});
    const sent = sendMock.mock.calls.map((c) => String(c[0]));
    expect(sent).toContain('-');
    // Penting: TIDAK mengirim 'x' (HOME) lebih dulu.
    expect(sent).not.toContain('x');
  });

  it('indikator kalibrasi menyuruh klik ZERO, bukan HOME', async () => {
    render(<App />);
    await connectViaHeader();
    expect(screen.getByText(/Belum Kalibrasi ZERO — Klik ZERO \(0m\) dulu/)).toBeTruthy();
    expect(screen.queryByText(/Klik HOME \(17m\) dulu/)).toBeNull();
  });
});

describe('ATG-6.1 — Uji Diskriminasi: satu popup + geser bebas + Simpan/Lanjut', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installDesktopBridge();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const setupDiscrim = async () => {
    render(<App />);
    await reachReady();
    fireEvent.click(btn('btn-menu-eval-diskriminasi'));
    await act(async () => {});
    // Centang dua titik uji (5 dan 6 m) supaya sekuens punya isi.
    await selectPoints([5, 6]);
  };

  const openDiscrimAt5 = async () => {
    await setupDiscrim();
    fireEvent.click(btn('btn-toolbar-uji-naik'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });
    await act(async () => {
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });
  };

  const pilihArah = (arah: 'UP' | 'DOWN') => {
    fireEvent.change(document.getElementById('select-discrim-direction') as HTMLSelectElement, {
      target: { value: arah }
    });
  };

  const isiJarak = (jarak: string) => {
    fireEvent.change(document.getElementById('input-discrim-distance') as HTMLInputElement, {
      target: { value: jarak }
    });
  };

  it('popup diskriminasi memuat dropdown arah, kolom jarak, dan tombol Geser', async () => {
    await openDiscrimAt5();

    // SATU popup saja.
    expect(document.querySelectorAll('#modal-measurement').length).toBe(1);
    expect(document.getElementById('panel-discrim-geser')).not.toBeNull();
    // Kontrol baru: arah & jarak mulai kosong, tombol Geser mati.
    const select = document.getElementById('select-discrim-direction') as HTMLSelectElement;
    const jarak = document.getElementById('input-discrim-distance') as HTMLInputElement;
    const geser = document.getElementById('btn-discrim-geser') as HTMLButtonElement;
    expect(select.value).toBe('');
    expect(jarak.value).toBe('');
    expect(geser.disabled).toBe(true);
    expect(geser.textContent).toContain('Geser');
    // Tombol lama 1 mm harus benar-benar hilang.
    expect(screen.queryByText('Maju 1 mm')).toBeNull();
    expect(screen.queryByText('Mundur 1 mm')).toBeNull();
    // Tombol Simpan dan "Lanjut ke titik berikutnya" keduanya ada.
    expect(btn('btn-measurement-save')).toBeTruthy();
    expect(btn('btn-measurement-next')).toBeTruthy();
    expect(screen.getByText('Lanjut ke titik berikutnya')).toBeTruthy();
  });

  it('pilih Mundur + isi 5 mm + klik Geser mengirim "!-5" (satu paket)', async () => {
    await openDiscrimAt5();
    const sendMock = window.desktopApp!.sendHardware as unknown as ReturnType<typeof vi.fn>;
    sendMock.mockClear();

    pilihArah('DOWN');
    isiJarak('5');
    const geser = document.getElementById('btn-discrim-geser') as HTMLButtonElement;
    expect(geser.disabled).toBe(false);
    fireEvent.click(geser);
    await act(async () => {});

    const sent = sendMock.mock.calls.map((c) => String(c[0]));
    expect(sent).toContain('!-5');
    expect(sent).not.toContain('!-1');
    // Selama menunggu balasan, tombol terkunci supaya tidak mengirim dua kali.
    expect(geser.disabled).toBe(true);
    expect(geser.textContent).toContain('Menggeser');
  });

  it('pilih Maju + isi 3 mm + Enter mengirim "!+3"', async () => {
    await openDiscrimAt5();
    const sendMock = window.desktopApp!.sendHardware as unknown as ReturnType<typeof vi.fn>;
    sendMock.mockClear();

    pilihArah('UP');
    isiJarak('3');
    fireEvent.keyDown(document.getElementById('input-discrim-distance') as HTMLInputElement, {
      key: 'Enter'
    });
    await act(async () => {});

    const sent = sendMock.mock.calls.map((c) => String(c[0]));
    expect(sent).toContain('!+3');
  });

  it('tombol Geser aktif lagi setelah balasan KOREKSI: datang', async () => {
    await openDiscrimAt5();
    const sendMock = window.desktopApp!.sendHardware as unknown as ReturnType<typeof vi.fn>;
    sendMock.mockClear();

    pilihArah('UP');
    isiJarak('2');
    fireEvent.click(document.getElementById('btn-discrim-geser') as HTMLButtonElement);
    await act(async () => {});
    expect((document.getElementById('btn-discrim-geser') as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      emitRx('KOREKSI:OK;POS=5002;TARGET=5002;DELTA=0;USED=0;LEFT=100');
    });
    expect((document.getElementById('btn-discrim-geser') as HTMLButtonElement).disabled).toBe(false);
  });

  it('bisa geser bolak-balik berkali-kali selama popup tetap terbuka', async () => {
    await openDiscrimAt5();
    const sendMock = window.desktopApp!.sendHardware as unknown as ReturnType<typeof vi.fn>;
    sendMock.mockClear();

    const shifts: Array<{ arah: 'UP' | 'DOWN'; jarak: number; paket: string; pos: number }> = [
      { arah: 'UP', jarak: 2, paket: '!+2', pos: 5002 },
      { arah: 'DOWN', jarak: 3, paket: '!-3', pos: 4999 },
      { arah: 'UP', jarak: 5, paket: '!+5', pos: 5004 },
      { arah: 'DOWN', jarak: 1, paket: '!-1', pos: 5003 },
      { arah: 'UP', jarak: 4, paket: '!+4', pos: 5007 }
    ];

    for (const [index, shift] of shifts.entries()) {
      pilihArah(shift.arah);
      isiJarak(String(shift.jarak));
      fireEvent.click(document.getElementById('btn-discrim-geser') as HTMLButtonElement);
      await act(async () => {});

      expect(String(sendMock.mock.calls[index][0])).toBe(shift.paket);
      expect((document.getElementById('btn-discrim-geser') as HTMLButtonElement).disabled).toBe(true);

      await act(async () => {
        emitRx(`KOREKSI:OK;POS=${shift.pos};TARGET=${shift.pos};DELTA=0;USED=0;LEFT=100`);
      });
      expect((document.getElementById('btn-discrim-geser') as HTMLButtonElement).disabled).toBe(false);
    }

    expect(sendMock.mock.calls.length).toBe(shifts.length);
    expect(document.getElementById('modal-measurement')).not.toBeNull();
  });

  it('tidak mengirim apa pun kalau arah/jarak masih kosong', async () => {
    await openDiscrimAt5();
    const sendMock = window.desktopApp!.sendHardware as unknown as ReturnType<typeof vi.fn>;
    sendMock.mockClear();

    // Arah sudah dipilih tapi jarak kosong: Enter memunculkan error, bukan gerak.
    pilihArah('UP');
    fireEvent.keyDown(document.getElementById('input-discrim-distance') as HTMLInputElement, {
      key: 'Enter'
    });
    await act(async () => {});
    expect(document.getElementById('lbl-discrim-error')?.textContent).toContain('Isi jarak');
    expect(sendMock.mock.calls.length).toBe(0);
  });

  it('menolak jarak desimal dan jarak di atas panjang rel', async () => {
    await openDiscrimAt5();
    const sendMock = window.desktopApp!.sendHardware as unknown as ReturnType<typeof vi.fn>;
    sendMock.mockClear();

    pilihArah('UP');
    isiJarak('1.5');
    fireEvent.keyDown(document.getElementById('input-discrim-distance') as HTMLInputElement, {
      key: 'Enter'
    });
    await act(async () => {});
    expect(document.getElementById('lbl-discrim-error')?.textContent).toContain('bilangan bulat');

    isiJarak('13001');
    fireEvent.keyDown(document.getElementById('input-discrim-distance') as HTMLInputElement, {
      key: 'Enter'
    });
    await act(async () => {});
    expect(document.getElementById('lbl-discrim-error')?.textContent).toContain('13000');
    expect(sendMock.mock.calls.length).toBe(0);
  });

  it('tombol Geser hidup lagi setelah timeout bila balasan hilang', async () => {
    await openDiscrimAt5();
    pilihArah('DOWN');
    isiJarak('1');
    fireEvent.click(document.getElementById('btn-discrim-geser') as HTMLButtonElement);
    await act(async () => {});
    expect((document.getElementById('btn-discrim-geser') as HTMLButtonElement).disabled).toBe(true);

    // 1 mm → 8.000 ms + margin 125 ms/mm = 8.125 ms; lewati dengan 9.000 ms.
    await act(async () => {
      vi.advanceTimersByTime(9000);
    });
    expect((document.getElementById('btn-discrim-geser') as HTMLButtonElement).disabled).toBe(false);
    expect(document.getElementById('lbl-discrim-timeout')).not.toBeNull();
  });

  it('klik Simpan menyimpan nilai, mengosongkan input, dan popup TETAP TERBUKA', async () => {
    await setupDiscrim();
    fireEvent.click(btn('btn-toolbar-uji-naik'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });
    await act(async () => {
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });

    const input = document.getElementById('input-measurement-value') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '5000.125' } });
    fireEvent.click(btn('btn-measurement-save'));
    await act(async () => {});

    // Popup tetap terbuka (bukan menutup).
    expect(document.getElementById('modal-measurement')).not.toBeNull();
    // Input dikosongkan supaya operator bisa isi nilai berikutnya.
    expect((document.getElementById('input-measurement-value') as HTMLInputElement).value).toBe('');
    // Nilai tersimpan di tabel (kolom deviasi/STD dengan 3 desimal).
    expect(document.body.textContent).toContain('5000.125');
  });

  it('klik "Lanjut ke titik berikutnya" menutup popup dan pindah ke titik berikutnya', async () => {
    await setupDiscrim();
    fireEvent.click(btn('btn-toolbar-uji-naik'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });
    await act(async () => {
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });
    expect(document.getElementById('modal-measurement')).not.toBeNull();

    fireEvent.click(btn('btn-measurement-next'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });

    // Popup ditutup, motor diarahkan ke titik berikutnya (6 m = 6000 mm).
    expect(document.getElementById('modal-measurement')).toBeNull();
    const sendMock = window.desktopApp!.sendHardware as unknown as ReturnType<typeof vi.fn>;
    const sent = sendMock.mock.calls.map((c) => String(c[0]));
    expect(sent).toContain('@6000');
  });

  it('firmware lama tanpa JOG=1: Maju 4 mm tetap mengirim "@+4" (dibatasi 10 cm)', async () => {
    // JABAT_TANGAN tanpa JOG=1 — jalur cadangan untuk board yang belum
    // di-flash ulang. Aplikasi harus tetap menggerakkan motor, bukan diam.
    render(<App />);
    await connectViaHeader();
    await act(async () => {
      emitRx('OK;FW=6.1;KOREKSI=1;STEP=1;MAX=100');
    });
    await act(async () => {
      emitRx('ZERO_DONE');
    });
    fireEvent.click(btn('btn-menu-eval-diskriminasi'));
    await act(async () => {});
    await selectPoints([5, 6]);

    fireEvent.click(btn('btn-toolbar-uji-naik'));
    await act(async () => { vi.advanceTimersByTime(0); });
    await act(async () => {
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });

    const sendMock = window.desktopApp!.sendHardware as unknown as ReturnType<typeof vi.fn>;
    sendMock.mockClear();
    pilihArah('UP');
    isiJarak('4');
    fireEvent.click(document.getElementById('btn-discrim-geser') as HTMLButtonElement);
    await act(async () => {});
    const sent = sendMock.mock.calls.map((c) => String(c[0]));
    expect(sent).toContain('@+4');
    expect(sent).not.toContain('!+4');
  });
});

describe('ATG-6.1 — Tera Ulang: popup sama dengan Uji Diskriminasi', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installDesktopBridge();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const setupTeraUlang = async () => {
    render(<App />);
    await reachReady();
    fireEvent.click(btn('btn-menu-tera-ulang'));
    await act(async () => {});
    // Tera Ulang mengosongkan centang saat mode dipilih.
    await selectPoints([5, 6]);
  };

  const openTeraUlangAt5 = async () => {
    await setupTeraUlang();
    fireEvent.click(btn('btn-toolbar-uji-naik'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });
    await act(async () => {
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });
  };

  const pilihArah = (arah: 'UP' | 'DOWN') => {
    fireEvent.change(document.getElementById('select-discrim-direction') as HTMLSelectElement, {
      target: { value: arah }
    });
  };

  const isiJarak = (jarak: string) => {
    fireEvent.change(document.getElementById('input-discrim-distance') as HTMLInputElement, {
      target: { value: jarak }
    });
  };

  it('memakai panel Geser, Simpan, dan Lanjut dengan judul TERA ULANG', async () => {
    await openTeraUlangAt5();

    expect(document.querySelectorAll('#modal-measurement').length).toBe(1);
    expect(document.querySelector('#modal-measurement h2')?.textContent).toBe('TERA ULANG');
    expect(document.getElementById('panel-discrim-geser')).not.toBeNull();
    expect(document.getElementById('select-discrim-direction')).not.toBeNull();
    expect(document.getElementById('input-discrim-distance')).not.toBeNull();
    expect(document.getElementById('btn-discrim-geser')).not.toBeNull();
    expect(btn('btn-measurement-save').textContent).toContain('Simpan');
    expect(btn('btn-measurement-next')).not.toBeNull();
    // Tombol khusus mode pengujian biasa tidak boleh ikut muncul.
    expect(document.getElementById('btn-measurement-skip')).toBeNull();
    expect(document.getElementById('lbl-measurement-offpoint')).toBeNull();
    expect(document.getElementById('panel-koreksi')).toBeNull();
  });

  it('Geser mengirim "!+2", Simpan tetap buka, lalu Lanjut pindah ke 6 m', async () => {
    await openTeraUlangAt5();
    const sendMock = window.desktopApp!.sendHardware as unknown as ReturnType<typeof vi.fn>;
    sendMock.mockClear();

    pilihArah('UP');
    isiJarak('2');
    fireEvent.click(document.getElementById('btn-discrim-geser') as HTMLButtonElement);
    await act(async () => {});
    expect(sendMock.mock.calls.map((c) => String(c[0]))).toContain('!+2');

    await act(async () => {
      emitRx('KOREKSI:OK;POS=5002;TARGET=5002;DELTA=0;USED=0;LEFT=100');
    });

    fireEvent.change(document.getElementById('input-measurement-value') as HTMLInputElement, {
      target: { value: '5000.125' }
    });
    fireEvent.click(btn('btn-measurement-save'));
    await act(async () => {});

    // Perilaku yang sama dengan Uji Diskriminasi: popup tetap terbuka.
    expect(document.getElementById('modal-measurement')).not.toBeNull();
    expect((document.getElementById('input-measurement-value') as HTMLInputElement).value).toBe('');
    expect(document.body.textContent).toContain('5000.125');

    fireEvent.click(btn('btn-measurement-next'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });
    expect(document.getElementById('modal-measurement')).toBeNull();
    expect(sendMock.mock.calls.map((c) => String(c[0]))).toContain('@6000');
  });

  it('kedatangan OFF_POINT memakai popup yang sama, bukan peringatan koreksi biasa', async () => {
    await setupTeraUlang();
    fireEvent.click(btn('btn-toolbar-uji-naik'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });
    await act(async () => {
      emitRx('ARRIVE:OFF_POINT;POS=5029;TARGET=5000;DELTA=29;SENSOR=FAIL');
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });

    expect(document.getElementById('panel-discrim-geser')).not.toBeNull();
    expect(document.getElementById('lbl-measurement-offpoint')).toBeNull();
    expect(document.getElementById('btn-measurement-skip')).toBeNull();
    expect(document.getElementById('panel-koreksi')).toBeNull();
  });

  it('Simpan + Lanjut di titik terakhir memunculkan popup pengujian selesai', async () => {
    await setupTeraUlang();

    fireEvent.click(btn('btn-toolbar-uji-naik'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });

    // Titik 5: Simpan lalu Lanjut ke titik 6.
    await act(async () => {
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });
    fireEvent.change(document.getElementById('input-measurement-value') as HTMLInputElement, {
      target: { value: '5000' }
    });
    fireEvent.click(btn('btn-measurement-save'));
    await act(async () => {});
    fireEvent.click(btn('btn-measurement-next'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });

    // Titik 6 (terakhir): Simpan lalu Lanjut → popup selesai.
    await act(async () => {
      emitRx('POS_DONE:6000');
      vi.advanceTimersByTime(0);
    });
    fireEvent.change(document.getElementById('input-measurement-value') as HTMLInputElement, {
      target: { value: '6000' }
    });
    fireEvent.click(btn('btn-measurement-save'));
    await act(async () => {});
    fireEvent.click(btn('btn-measurement-next'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });

    expect(document.getElementById('modal-sequence-complete')).not.toBeNull();
    expect(screen.getByText('PENGUJIAN NAIK SELESAI')).toBeTruthy();
  });
});

describe('ATG-6.1 — popup "pengujian selesai" di akhir sekuens semua mode', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installDesktopBridge();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const runTwoPointUpSequence = async () => {
    render(<App />);
    await reachReady();
    // Centang titik 5 dan 6.
    await selectPoints([5, 6]);

    fireEvent.click(btn('btn-toolbar-uji-naik'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });

    // Titik 5: tiba → popup → Simpan
    await act(async () => {
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });
    fireEvent.change(document.getElementById('input-measurement-value') as HTMLInputElement, {
      target: { value: '5000' }
    });
    fireEvent.click(btn('btn-measurement-save'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });

    // Titik 6 (terakhir): tiba → popup → Simpan → popup selesai harus muncul
    await act(async () => {
      emitRx('POS_DONE:6000');
      vi.advanceTimersByTime(0);
    });
    fireEvent.change(document.getElementById('input-measurement-value') as HTMLInputElement, {
      target: { value: '6000' }
    });
    fireEvent.click(btn('btn-measurement-save'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });
  };

  it('PENGUJIAN NAIK selesai → popup "PENGUJIAN NAIK SELESAI"', async () => {
    await runTwoPointUpSequence();
    expect(document.getElementById('modal-sequence-complete')).not.toBeNull();
    expect(screen.getByText('PENGUJIAN NAIK SELESAI')).toBeTruthy();
  });

  it('popup selesai muncul juga di mode UJI DISKRIMINASI', async () => {
    render(<App />);
    await reachReady();
    fireEvent.click(btn('btn-menu-eval-diskriminasi'));
    await act(async () => {});
    await selectPoints([5, 6]);

    fireEvent.click(btn('btn-toolbar-uji-naik'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });

    // Titik 5: isi + "Lanjut ke titik berikutnya"
    await act(async () => {
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });
    fireEvent.change(document.getElementById('input-measurement-value') as HTMLInputElement, {
      target: { value: '5000' }
    });
    fireEvent.click(btn('btn-measurement-save'));
    await act(async () => {});
    fireEvent.click(btn('btn-measurement-next'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });

    // Titik 6 (terakhir): isi + "Lanjut ke titik berikutnya" → popup selesai
    await act(async () => {
      emitRx('POS_DONE:6000');
      vi.advanceTimersByTime(0);
    });
    fireEvent.change(document.getElementById('input-measurement-value') as HTMLInputElement, {
      target: { value: '6000' }
    });
    fireEvent.click(btn('btn-measurement-save'));
    await act(async () => {});
    fireEvent.click(btn('btn-measurement-next'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });

    expect(document.getElementById('modal-sequence-complete')).not.toBeNull();
    expect(screen.getByText('PENGUJIAN NAIK SELESAI')).toBeTruthy();
  });

  it('popup selesai TIDAK muncul kalau operator Lewati titik terakhir', async () => {
    render(<App />);
    await reachReady();
    await selectPoints([5]);

    fireEvent.click(btn('btn-toolbar-uji-naik'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });
    await act(async () => {
      emitRx('POS_DONE:5000');
      vi.advanceTimersByTime(0);
    });
    fireEvent.click(btn('btn-measurement-close'));
    await act(async () => {
      vi.advanceTimersByTime(0);
    });

    expect(document.getElementById('modal-sequence-complete')).toBeNull();
    expect(screen.queryByText('PENGUJIAN NAIK SELESAI')).toBeNull();
  });
});
