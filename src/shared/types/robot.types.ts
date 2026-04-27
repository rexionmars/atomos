export type ServoIndex = 0 | 1 | 2 | 3;

export interface ServoPositionDTO {
  servo: ServoIndex;
  angleDeg: number;
}

export interface RobotStatusDTO {
  connected: boolean;
  deviceAddress: string | null;
  servos: [number, number, number, number];
}

export interface SetServoPayload {
  servo: ServoIndex;
  angleDeg: number;
}
