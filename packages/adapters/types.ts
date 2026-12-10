import type { MealPeriod } from '../shared/types';

export interface CheckAvailabilityInput {
  bookingUrl: string;
  branchName: string;
  date: string; // YYYY-MM-DD (Asia/Taipei)
  mealPeriod: MealPeriod;
  partySize: number;
}

export interface CheckAvailabilityResult {
  available: boolean;
  slots: string[];
  manualRequired?: boolean;
  error?: string;
}

/**
 * 訂位平台適配器共用介面（inline 與 EZTABLE 將於階段三／四各自實作）
 */
export interface BookingPlatformAdapter {
  detectBranches(bookingUrl: string): Promise<string[]>;
  checkAvailability(input: CheckAvailabilityInput): Promise<CheckAvailabilityResult>;
}
