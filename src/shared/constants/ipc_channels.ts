export const IPC_CHANNELS = {
  // Camera
  CAMERA_LIST_DEVICES: 'camera:list-devices',
  CAMERA_START_STREAM: 'camera:start-stream',
  CAMERA_STOP_STREAM: 'camera:stop-stream',
  CAMERA_CAPTURE_FRAME: 'camera:capture-frame',
  CAMERA_SAVE_SESSION: 'camera:save-session',

  // BLE — MSI device
  BLE_SCAN: 'ble:scan',
  BLE_CONNECT: 'ble:connect',
  BLE_DISCONNECT: 'ble:disconnect',
  BLE_SET_LED: 'ble:set-led',
  BLE_ALL_OFF: 'ble:all-off',
  BLE_STATUS: 'ble:status',
  BLE_STATUS_UPDATE: 'ble:status-update',
  BLE_CONNECTED: 'ble:connected',
  BLE_DISCONNECTED: 'ble:disconnected',

  // BLE — Robot (SCARA)
  BLE_SET_SERVO: 'ble:set-servo',
  BLE_ROBOT_STATUS: 'ble:robot-status',
  BLE_ROBOT_STATUS_UPDATE: 'ble:robot-status-update',

  // Capture pipeline
  PIPELINE_START: 'pipeline:start',
  PIPELINE_PROGRESS: 'pipeline:progress',
  PIPELINE_COMPLETE: 'pipeline:complete',
  PIPELINE_CANCEL: 'pipeline:cancel',
  PIPELINE_STEP_READY: 'pipeline:step-ready',
  PIPELINE_STEP_CAPTURED: 'pipeline:step-captured',

  // Application
  APP_SELECT_DIRECTORY: 'app:select-directory',
  APP_SAVE_FILE_DIALOG: 'app:save-file-dialog',
  APP_OPEN_FILE_DIALOG: 'app:open-file-dialog',
  APP_WRITE_FILE:       'app:write-file',

  // Python analysis backend
  PY_HEALTH:          'py:health',
  PY_ANALYSE_SESSION: 'py:analyse-session',
  PY_ANALYSE_SPECTRUM:'py:analyse-spectrum',
  PY_ANALYSE_BANDSTATS:'py:analyse-band-stats',
  PY_ANALYSE_ROI:     'py:analyse-roi',
  PY_ANALYSE_PCA:     'py:analyse-pca',
  PY_STATUS:          'py:status',
} as const;

export type IpcChannel = typeof IPC_CHANNELS[keyof typeof IPC_CHANNELS];
