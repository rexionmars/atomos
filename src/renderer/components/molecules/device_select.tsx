import React, { useCallback } from 'react';
import { useCameraStore } from '../../stores/camera.store';

const DeviceSelect: React.FC = () => {
  const { devices, selectedDeviceId, selectDevice } = useCameraStore();

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      selectDevice(e.target.value);
    },
    [selectDevice]
  );

  return (
    <select
      value={selectedDeviceId ?? ''}
      onChange={handleChange}
      className="w-full bg-msi-panel border border-msi-border rounded text-xs text-msi-text
        px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-msi-accent/50 focus:border-msi-accent/50"
    >
      {devices.length === 0 ? (
        <option value="">No camera detected</option>
      ) : (
        devices.map((d) => (
          <option key={d.deviceId} value={d.deviceId}>
            {d.label}
          </option>
        ))
      )}
    </select>
  );
};

export default DeviceSelect;
