export type Phase = 'lobby' | 'playing' | 'finished';

export type PartId = 'leftLeg' | 'rightLeg' | 'leftArm' | 'rightArm' | 'core';

export interface PlayerView {
  id: string;
  name: string;
  color: string;
  parts: PartId[];
  connected: boolean;
}

export interface RunResult {
  timeSeconds: number;
  faceplants: number;
  grabbedFlag: boolean;
}

export interface RoomView {
  code: string;
  phase: Phase;
  round: number;
  players: PlayerView[];
  lastResult: RunResult | null;
  bestResult: RunResult | null;
  hostConnected: boolean;
}

export interface HostResult {
  code: string;
  hostToken: string;
}

export interface JoinResult {
  code: string;
  token: string;
  playerId: string;
}

export type HapticKind = 'step' | 'grab' | 'slip' | 'fall' | 'checkpoint' | 'finish';

export const PART_INFO: Record<PartId, { label: string; icon: string; hint: string }> = {
  leftLeg: { label: 'Left leg', icon: '🦵', hint: 'Drag where the foot should go.' },
  rightLeg: { label: 'Right leg', icon: '🦵', hint: 'Drag where the foot should go.' },
  leftArm: { label: 'Left arm', icon: '💪', hint: 'Drag where the hand should go. Hold GRAB to grip.' },
  rightArm: { label: 'Right arm', icon: '💪', hint: 'Drag where the hand should go. Hold GRAB to grip.' },
  core: { label: 'Core', icon: '🫃', hint: 'Slide to lean the body. Keep it upright!' },
};

export const isArm = (part: PartId) => part === 'leftArm' || part === 'rightArm';
export const isLeg = (part: PartId) => part === 'leftLeg' || part === 'rightLeg';
