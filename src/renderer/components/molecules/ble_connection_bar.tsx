import React, { useState } from 'react';
import type { BleDeviceDTO } from '../../../shared/types/ble.types';

interface BleConnectionBarProps {
  device: 'robot' | 'msi';
  label: string;
  connected: boolean;
  address: string | null;
  scannedDevices: BleDeviceDTO[];
  isScanning: boolean;
  onScan: () => void;
  onConnect: (address: string) => void;
  onDisconnect: () => void;
}

const BleConnectionBar: React.FC<BleConnectionBarProps> = ({
  label,
  connected,
  address,
  scannedDevices,
  isScanning,
  onScan,
  onConnect,
  onDisconnect,
}) => {
  const [selectedAddress, setSelectedAddress] = useState<string>('');

  return (
    <div className="flex flex-col gap-2">
      {/* Status row */}
      <div className="flex items-center gap-2">
        <span
          className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
            connected ? 'bg-msi-green animate-pulse' : 'bg-msi-muted'
          }`}
        />
        <span className="text-[10px] font-mono text-msi-muted tracking-widest uppercase flex-1">
          {label}
        </span>
        {connected && address && (
          <span className="text-[9px] font-mono text-msi-muted truncate max-w-[100px]">{address}</span>
        )}
      </div>

      {/* Actions */}
      {!connected ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex gap-1.5">
            <button
              onClick={onScan}
              disabled={isScanning}
              className="flex-1 px-2 py-1 text-[10px] font-mono uppercase tracking-wider border border-msi-border text-msi-muted hover:text-msi-text hover:border-msi-text transition-colors disabled:opacity-40"
            >
              {isScanning ? 'Scanning…' : 'Scan'}
            </button>
            <button
              onClick={() => selectedAddress && onConnect(selectedAddress)}
              disabled={!selectedAddress || isScanning}
              className="flex-1 px-2 py-1 text-[10px] font-mono uppercase tracking-wider bg-msi-accent text-white hover:opacity-90 transition-opacity disabled:opacity-40"
            >
              Connect
            </button>
          </div>

          {scannedDevices.length > 0 && (
            <select
              value={selectedAddress}
              onChange={(e) => setSelectedAddress(e.target.value)}
              className="w-full bg-msi-panel border border-msi-border text-msi-text text-[10px] font-mono px-2 py-1 focus:outline-none focus:border-msi-accent"
            >
              <option value="">— select device —</option>
              {scannedDevices.map((d) => (
                <option key={d.address} value={d.address}>
                  {d.name} ({d.address.slice(-8)})
                </option>
              ))}
            </select>
          )}
        </div>
      ) : (
        <button
          onClick={onDisconnect}
          className="px-2 py-1 text-[10px] font-mono uppercase tracking-wider border border-msi-red text-msi-red hover:bg-msi-red hover:text-white transition-colors"
        >
          Disconnect
        </button>
      )}
    </div>
  );
};

export default BleConnectionBar;
