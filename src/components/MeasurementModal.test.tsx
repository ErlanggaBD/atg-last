import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MeasurementModal } from './MeasurementModal';
import { type CorrectionState } from '../arrival';

const baseProps = {
  meter: 5,
  direction: 'UP' as const,
  isCalibration: false,
  isOpen: true,
  onClose: () => {},
  onConfirm: () => {},
};

describe('MeasurementModal', () => {
  it('tidak dirender saat tertutup', () => {
    render(<MeasurementModal {...baseProps} isOpen={false} />);
    expect(screen.queryByText('INPUT HASIL PENGUJIAN')).toBeNull();
  });

  it('menampilkan titik dan arah uji', () => {
    render(<MeasurementModal {...baseProps} meter={7} direction="DOWN" />);
    expect(screen.getByText('INPUT HASIL PENGUJIAN')).toBeTruthy();
    expect(screen.getByText(/Titik 7 m/)).toBeTruthy();
    expect(screen.getByText(/Uji Turun/)).toBeTruthy();
  });

  it('label kalibrasi tampil saat mode KALIBRASI', () => {
    render(<MeasurementModal {...baseProps} isCalibration={true} />);
    expect(screen.getByText(/nilai standar kalibrasi/)).toBeTruthy();
  });

  it('menolak input non-angka dan menampilkan error', () => {
    render(<MeasurementModal {...baseProps} onConfirm={() => {}} />);
    const input = document.getElementById('input-measurement-value') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'abc' } });
    fireEvent.click(document.getElementById('btn-measurement-save') as HTMLButtonElement);
    expect(screen.getByText('Nilai harus berupa angka.')).toBeTruthy();
  });

  it('menyimpan nilai valid lewat onConfirm', () => {
    const onConfirm = vi.fn();
    render(<MeasurementModal {...baseProps} onConfirm={onConfirm} />);
    const input = document.getElementById('input-measurement-value') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '5000.000' } });
    fireEvent.click(document.getElementById('btn-measurement-save') as HTMLButtonElement);
    expect(onConfirm).toHaveBeenCalledWith(5000);
  });

  it('Enter menyimpan nilai, Escape membatalkan', () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    render(<MeasurementModal {...baseProps} onConfirm={onConfirm} onClose={onClose} />);
    const input = document.getElementById('input-measurement-value') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '12.5' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onConfirm).toHaveBeenCalledWith(12.5);

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  // ---------------------------------------------------------------------
  // Titik di LUAR TITIK UJI (firmware: ARRIVE:OFF_POINT — sensor A0 tidak
  // mengonfirmasi). Operator tetap boleh mengisikan nilai, atau melewati titik.
  // ---------------------------------------------------------------------
  const offPoint = { status: 'OFF_POINT' as const, posMm: 10029, targetMm: 10000, deltaMm: 29 };

  it('tidak menampilkan peringatan saat kedatangan normal', () => {
    render(<MeasurementModal {...baseProps} offPoint={null} onSkip={() => {}} />);
    expect(document.getElementById('lbl-measurement-offpoint')).toBeNull();
    expect(document.getElementById('btn-measurement-skip')).toBeNull();
    // Perilaku lama harus utuh: dua tombol, label "Simpan".
    expect(screen.getByText('Simpan')).toBeTruthy();
    expect(screen.getByText('Batal')).toBeTruthy();
  });

  it('tidak menampilkan peringatan kalau offPoint tidak diberikan sama sekali', () => {
    render(<MeasurementModal {...baseProps} onSkip={() => {}} />);
    expect(document.getElementById('lbl-measurement-offpoint')).toBeNull();
    expect(screen.getByText('Simpan')).toBeTruthy();
  });

  it('menampilkan peringatan meleset beserta angka selisih dan posisi', () => {
    render(<MeasurementModal {...baseProps} meter={10} offPoint={offPoint} onSkip={() => {}} />);
    const banner = document.getElementById('lbl-measurement-offpoint');
    expect(banner).not.toBeNull();
    expect(screen.getByText(/MOTOR BERHENTI DI LUAR TITIK UJI/)).toBeTruthy();
    expect(screen.getByText('meleset 2.9 cm')).toBeTruthy();
    expect(screen.getByText(/10000 mm/)).toBeTruthy();
    expect(screen.getByText(/10029 mm/)).toBeTruthy();
  });

  it('menyebut "kurang" saat motor berhenti sebelum target', () => {
    render(
      <MeasurementModal
        {...baseProps}
        offPoint={{ status: 'OFF_POINT', posMm: 9970, targetMm: 10000, deltaMm: -30 }}
        onSkip={() => {}}
      />
    );
    expect(screen.getByText('kurang 3.0 cm')).toBeTruthy();
  });

  it('menawarkan tepat dua pilihan: Isi Nilai & Simpan, dan Lewati Titik', () => {
    render(<MeasurementModal {...baseProps} offPoint={offPoint} onSkip={() => {}} />);
    // Nama tombol dicari lewat tombolnya supaya tidak bentrok dengan kalimat
    // penjelas di banner peringatan yang juga menyebut nama aksi tersebut.
    const saveBtn = document.getElementById('btn-measurement-save') as HTMLButtonElement;
    const skipBtn = document.getElementById('btn-measurement-skip') as HTMLButtonElement;
    expect(saveBtn.textContent).toContain('Isi Nilai & Simpan');
    expect(skipBtn.textContent).toContain('Lewati Titik');
    expect(screen.getAllByText('Lewati Titik').length).toBeGreaterThan(0);
    // "Batal" disembunyikan: di mode ini pilnya sama dengan Lewati Titik, jadi
    // tidak boleh ada pintasan ketiga yang ambigu.
    expect(screen.queryByText('Batal')).toBeNull();
  });

  it('tetap menyimpan nilai saat operator memilih Isi Nilai & Simpan', () => {
    const onConfirm = vi.fn();
    const onSkip = vi.fn();
    render(
      <MeasurementModal {...baseProps} meter={10} offPoint={offPoint} onConfirm={onConfirm} onSkip={onSkip} />
    );
    const input = document.getElementById('input-measurement-value') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '5000.000' } });
    fireEvent.click(document.getElementById('btn-measurement-save') as HTMLButtonElement);
    expect(onConfirm).toHaveBeenCalledWith(5000);
    // Memilih simpan TIDAK boleh sekaligus melewati titik.
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('melewati titik tanpa menyimpan nilai saat operator memilih Lewati Titik', () => {
    const onConfirm = vi.fn();
    const onSkip = vi.fn();
    render(
      <MeasurementModal {...baseProps} meter={10} offPoint={offPoint} onConfirm={onConfirm} onSkip={onSkip} />
    );
    const input = document.getElementById('input-measurement-value') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '5000.000' } });
    fireEvent.click(document.getElementById('btn-measurement-skip') as HTMLButtonElement);
    expect(onSkip).toHaveBeenCalledTimes(1);
    // Nilai yang diketik harus dibuang, bukan ikut tersimpan diam-diam.
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('Escape pada titik meleset berarti Lewati Titik, bukan batal diam-diam', () => {
    const onConfirm = vi.fn();
    const onSkip = vi.fn();
    const onClose = vi.fn();
    render(
      <MeasurementModal
        {...baseProps}
        offPoint={offPoint}
        onConfirm={onConfirm}
        onSkip={onSkip}
        onClose={onClose}
      />
    );
    const input = document.getElementById('input-measurement-value') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '5000.000' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('Enter pada titik meleset tetap menyimpan, bukan melewati', () => {
    const onConfirm = vi.fn();
    const onSkip = vi.fn();
    render(
      <MeasurementModal {...baseProps} offPoint={offPoint} onConfirm={onConfirm} onSkip={onSkip} />
    );
    const input = document.getElementById('input-measurement-value') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '42.5' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onConfirm).toHaveBeenCalledWith(42.5);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('validasi angka tetap berlaku di titik meleset', () => {
    const onConfirm = vi.fn();
    render(<MeasurementModal {...baseProps} offPoint={offPoint} onConfirm={onConfirm} onSkip={() => {}} />);
    const input = document.getElementById('input-measurement-value') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'abc' } });
    fireEvent.click(document.getElementById('btn-measurement-save') as HTMLButtonElement);
    expect(screen.getByText('Nilai harus berupa angka.')).toBeTruthy();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('menyesuaikan petunjuk keyboard saat titik meleset', () => {
    render(<MeasurementModal {...baseProps} offPoint={offPoint} onSkip={() => {}} />);
    expect(screen.getByText(/Esc untuk melewati titik ini/)).toBeTruthy();
    expect(screen.queryByText(/Esc untuk membatalkan/)).toBeNull();
  });
});

// ===== ATG-6.0 — KOREKSI JARAK MANUAL (maju / mundur) =====================
// Tombol koreksi hidup dari props `correction`, BUKAN dari offPoint: begitu
// koreksi mengembalikan posisi ke dalam toleransi, offPoint jadi null dan
// peringatan hilang — tapi tombol wajib tetap ada supaya operator boleh terus
// mengoreksi sampai jatah habis.
describe('MeasurementModal — koreksi jarak', () => {
  // Motor berhenti 2,9 cm melewati target.
  const offPoint = { status: 'OFF_POINT' as const, posMm: 10029, targetMm: 10000, deltaMm: 29 };

  const correction = (over: Partial<CorrectionState> = {}): CorrectionState => ({
    leftMm: 90,
    // Langkah 1 mm → 90 mm sisa = 90 klik. Kedua angka harus konsisten,
    // kalau tidak panel menampilkan dua angka yang saling bertentangan.
    clicksLeft: 90,
    pending: false,
    notice: null,
    inTolerance: false,
    ...over
  });

  const panel = () => document.getElementById('panel-koreksi');
  const maju = () => document.getElementById('btn-koreksi-maju') as HTMLButtonElement;
  const mundur = () => document.getElementById('btn-koreksi-mundur') as HTMLButtonElement;

  it('tidak ada panel koreksi saat arrival normal (tidak ada yang perlu dikoreksi)', () => {
    render(<MeasurementModal {...baseProps} correction={null} onJog={() => {}} />);
    expect(panel()).toBeNull();
    expect(document.getElementById('btn-koreksi-maju')).toBeNull();
  });

  it('panel koreksi muncul saat motor meleset, lengkap dengan dua tombol', () => {
    render(
      <MeasurementModal {...baseProps} offPoint={offPoint} correction={correction()} onJog={() => {}} koreksiDidukung={true} />
    );
    expect(panel()).not.toBeNull();
    expect(maju()).not.toBeNull();
    expect(mundur()).not.toBeNull();
    expect(maju().textContent).toContain('Maju 1 mm');
    expect(mundur().textContent).toContain('Mundur 1 mm');
  });

  it('klik Maju memanggil onJog dengan arah UP', () => {
    const onJog = vi.fn();
    render(<MeasurementModal {...baseProps} offPoint={offPoint} correction={correction()} onJog={onJog} koreksiDidukung={true} />);
    fireEvent.click(maju());
    expect(onJog).toHaveBeenCalledWith('UP');
  });

  it('klik Mundur memanggil onJog dengan arah DOWN', () => {
    const onJog = vi.fn();
    render(<MeasurementModal {...baseProps} offPoint={offPoint} correction={correction()} onJog={onJog} koreksiDidukung={true} />);
    fireEvent.click(mundur());
    expect(onJog).toHaveBeenCalledWith('DOWN');
  });

  it('tombol tetap ada setelah peringatan hilang (posisi sudah di toleransi)', () => {
    // offPoint = null: peringatan sudah lenyap karena koreksi berhasil.
    // Panel koreksi WAJIB tetap ada di popup yang sama.
    render(
      <MeasurementModal
        {...baseProps}
        offPoint={null}
        correction={correction({ inTolerance: true })}
        onJog={() => {}}
        koreksiDidukung={true}
      />
    );
    expect(document.getElementById('lbl-measurement-offpoint')).toBeNull();
    expect(panel()).not.toBeNull();
    expect(maju().disabled).toBe(false);
    expect(mundur().disabled).toBe(false);
    expect(document.getElementById('lbl-koreksi-sisa')?.textContent).toContain('sudah di dalam toleransi');
    // Popup tetap menyediakan input nilai untuk operator.
    expect(document.getElementById('input-measurement-value')).not.toBeNull();
  });

  it('menampilkan sisa jatah dalam mm dan jumlah klik', () => {
    render(<MeasurementModal {...baseProps} offPoint={offPoint} correction={correction()} onJog={() => {}} koreksiDidukung={true} />);
    const sisa = document.getElementById('lbl-koreksi-sisa');
    expect(sisa?.textContent).toContain('90 mm');
    expect(sisa?.textContent).toContain('90 klik lagi');
  });

  it('tombol dimatikan saat jatah habis', () => {
    render(
      <MeasurementModal
        {...baseProps}
        offPoint={offPoint}
        correction={correction({ leftMm: 0, clicksLeft: null })}
        onJog={() => {}}
        koreksiDidukung={true}
      />
    );
    expect(maju().disabled).toBe(true);
    expect(mundur().disabled).toBe(true);
    expect(document.getElementById('lbl-koreksi-sisa')?.textContent).toMatch(/sudah habis/);
  });

  it('tombol dimatikan sementara menunggu balasan firmware', () => {
    // Mencegah klik ganda mengirim dua '@+1' sebelum balasan pertama tiba.
    const onJog = vi.fn();
    render(
      <MeasurementModal {...baseProps} offPoint={offPoint} correction={correction({ pending: true })} onJog={onJog} />
    );
    expect(maju().disabled).toBe(true);
    fireEvent.click(maju());
    expect(onJog).not.toHaveBeenCalled();
    expect(document.getElementById('lbl-koreksi-sisa')?.textContent).toContain('Menggeser pillar');
  });

  it('menampilkan alasan penolakan dari firmware', () => {
    render(
      <MeasurementModal
        {...baseProps}
        offPoint={offPoint}
        correction={correction({ notice: 'Jatah koreksi 10 cm sudah habis.' })}
        onJog={() => {}}
        koreksiDidukung={true}
      />
    );
    expect(document.getElementById('lbl-koreksi-notice')?.textContent).toContain('sudah habis');
  });
});