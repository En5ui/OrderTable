import type { BookingPlatform } from '../shared/types';
import { EztableAdapter } from './eztable';
import { InlineAdapter } from './inline';
import type { BookingPlatformAdapter } from './types';

const eztableAdapter = new EztableAdapter();
const inlineAdapter = new InlineAdapter();

export function getPlatformAdapter(platform: BookingPlatform): BookingPlatformAdapter {
  switch (platform) {
    case 'eztable':
      return eztableAdapter;
    case 'inline':
      return inlineAdapter;
    default:
      throw new Error('無法辨識此網址的訂位平台，請先手動選擇 inline 或 EZTABLE 後再辨識分店');
  }
}
