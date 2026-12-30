import type { IconId } from '../game/LevelUp';

/** 24x24・線画の SVG アイコン。色は currentColor を継承する */
const PATHS: Record<IconId, string> = {
  pulse: '<path d="M3 12h7M14 12h7"/><path d="M10 7l5 5-5 5"/><path d="M5 7.5h2M5 16.5h2"/>',
  hyperstream: '<path d="M2 12h20"/><path d="M4 7l14 0M4 17h14"/><path d="M17 3.500l5 8.500-5 8.500"/>',
  orbital: '<circle cx="12" cy="12" r="2.500"/><path d="M12 2c4 1 6 3 7 6l-4-1.500zM22 14c-2 4-4 6-8 7l2.500-3.500zM2.500 16C1 12 2 8 4.500 5.500L5 10z"/>',
  deathcyclone: '<circle cx="12" cy="12" r="1.800"/><path d="M12 7a5 5 0 0 1 5 5M12 17a5 5 0 0 1-5-5"/><path d="M12 2a10 10 0 0 1 9.500 7L17 7zM12 22a10 10 0 0 1-9.500-7L7 17zM2 12a10 10 0 0 1 4-8l0 5zM22 12a10 10 0 0 1-4 8v-5z"/>',
  lightning: '<path d="M13 2L6 12.500h5L8.500 22 18 10h-5.500L16 2z"/>',
  shockwave: '<circle cx="12" cy="12" r="2"/><circle cx="12" cy="12" r="5.800"/><path d="M4.500 4.500a10.600 10.600 0 0 0 0 15M19.500 4.500a10.600 10.600 0 0 1 0 15"/>',
  missile: '<path d="M20.500 3.500c-6 0-10 3-12.500 8l4.500 4.500c5-2.500 8-6.500 8-12.500z"/><path d="M8.500 11H4.500l3-3.500h3M13 15.500v4l3.500-3v-3M7 14.500L3.500 20.500l6-3.500"/>',
  novabarrage: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.800 2.800M16.200 16.200L19 19M19 5l-2.800 2.800M7.800 16.200L5 19"/>',
  laser: '<path d="M8 4l6 8-6 8H2z" transform="translate(1 0)"/><path d="M15 12h7M14 9l7-3M14 15l7 3"/>',
  power: '<path d="M12 2.500l8.200 4.750v9.500L12 21.500l-8.200-4.750v-9.500z"/><path d="M12 7.500v9M8 11l4-3.500 4 3.500"/>',
  overclock: '<circle cx="12" cy="13" r="8"/><path d="M12 13l3.500-4.500M9.500 2.500h5M12 2.500V5"/>',
  thruster: '<path d="M4 6l6 6-6 6M12 6l6 6-6 6"/>',
  magnet: '<path d="M5 3v9a7 7 0 0 0 14 0V3h-4.500v9a2.500 2.500 0 0 1-5 0V3z"/><path d="M5 7h4.500M14.500 7H19"/>',
  armor: '<path d="M12 2.500l8 3v6c0 5-3.500 8.500-8 10-4.500-1.500-8-5-8-10v-6z"/><path d="M12 8v7M8.500 11.500h7"/>',
  critical: '<circle cx="12" cy="12" r="6.500"/><path d="M12 2v5.500M12 16.500V22M2 12h5.500M16.500 12H22"/><circle cx="12" cy="12" r=".8"/>',
  repair: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
  limit: '<path d="M12 2l3 7 7 .6-5.300 4.700L18.300 21.500 12 17.500l-6.300 4 1.600-7.200L2 9.600 9 9z"/>',
};

export function icon(id: IconId): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${PATHS[id]}</svg>`;
}

export const SOUND_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 9.500v5h3.500L12 19V5L7.500 9.500z"/><path d="M15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/></svg>';
export const SOUND_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 9.500v5h3.500L12 19V5L7.500 9.500z"/><path d="M16 9.500l5 5M21 9.500l-5 5"/></svg>';
export const PAUSE_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h3.500v14H7zM13.500 5H17v14h-3.500z"/></svg>';
