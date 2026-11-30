import React from 'react';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { MeasurementModal } from './MeasurementModal';
import { SequenceCompleteModal } from './SequenceCompleteModal';
import { SettingsModal } from './SettingsModal';
import { PreviewModal } from './PreviewModal';
import { HardwareOfflineModal } from './HardwareOfflineModal';
import { type ExportSettings, type TcpConnectionConfig } from '../types';

const exportSettings: ExportSettings = {
  operatorName: 'Operator',
  nomorSeriAtg: 'SN-1',
  merkModelAtg: 'ATG',
  instansiPemilik: 'Instansi',
  lokasiPengujian: 'Lab',
  batasKesalahanIzinMm: 1,
  suhuRuangan: 25,
  kelembapan: 50,
  formatEkspor: 'CSV',
  fileNamePrefix: 'atg'
};

const tcpConfig: TcpConnectionConfig = {
  host: '192.168.1.10',
  port: 5000,
  timeoutMs: 3000,
  autoReconnect: true
};

const expectNoBlur = (ui: React.ReactElement) => {
  const { container, unmount } = render(ui);
  expect(container.querySelector('[class*="backdrop-blur"]')).toBeNull();
  unmount();
};

describe('latar semua popup tanpa blur', () => {
  it('MeasurementModal', () => {
    expectNoBlur(
      <MeasurementModal
        meter={5}
        direction="UP"
        isCalibration={false}
        isOpen={true}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );
  });

  it('SequenceCompleteModal', () => {
    expectNoBlur(
      <SequenceCompleteModal isOpen={true} direction="UP" totalPoints={2} onClose={() => {}} />
    );
  });

  it('SettingsModal', () => {
    expectNoBlur(
      <SettingsModal
        isOpen={true}
        onClose={() => {}}
        exportSettings={exportSettings}
        onSaveExportSettings={() => {}}
        tcpConfig={tcpConfig}
        onSaveTcpConfig={() => {}}
      />
    );
  });

  it('PreviewModal', () => {
    expectNoBlur(
      <PreviewModal
        isOpen={true}
        onClose={() => {}}
        rows={[]}
        activeTestMode="UJI_DISKRIMINASI"
        exportSettings={exportSettings}
        lastCalibrationTimestamp="-"
        onExportCsv={() => {}}
      />
    );
  });

  it('HardwareOfflineModal', () => {
    expectNoBlur(
      <HardwareOfflineModal
        isOpen={true}
        actionLabel="Uji"
        host={tcpConfig.host}
        port={tcpConfig.port}
        onClose={() => {}}
        onTryConnect={() => {}}
      />
    );
  });
});
