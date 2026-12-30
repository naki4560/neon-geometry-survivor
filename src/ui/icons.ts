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
  tempest: '<circle cx="5" cy="17" r="2.2"/><circle cx="19" cy="17" r="2.2"/><circle cx="12" cy="5" r="2.2"/><path d="M11 7l-2 4 2 1-4.500 3.500M13 7l2 4-2 1 4.500 3.500M7.500 17l3-1 1 2 1.500-2 1 2 2.500-1"/>',
  gravity: '<circle cx="12" cy="12" r="2.800" fill="currentColor"/><path d="M12 5.500a6.500 6.500 0 0 1 6.500 6.500M12 18.500A6.500 6.500 0 0 1 5.500 12M12 2a10 10 0 0 0-10 10M12 22a10 10 0 0 0 10-10"/>',
  spectrum: '<circle cx="12" cy="12" r="2.500"/><path d="M12 2v7M12 15v7M3.300 7l6 3.500M14.700 13.500l6 3.500M3.300 17l6-3.500M14.700 10.500l6-3.500"/>',
  icosa: '<path d="M12 2.500l8.200 4.750v9.500L12 21.500l-8.200-4.750v-9.500z"/><path d="M12 7l4.500 8h-9zM12 2.500V7M3.800 7.250L12 7l8.200.250M7.500 15l-3.700 1.750M16.500 15l3.700 1.750M7.500 15L12 21.500 16.500 15M3.800 7.250L7.500 15M20.200 7.250L16.500 15"/>',
  volt: '<path d="M12 3l9.500 17h-19z"/><path d="M12 3v11M2.500 20L12 14l9.500 6"/>',
  bastion: '<path d="M12 2.500l8.500 4.800v9.400L12 21.500l-8.500-4.800V7.300z"/><path d="M12 12v9.500M12 12L3.500 7.300M12 12l8.500-4.700"/>',
  cyclo: '<path d="M12 2l8.500 10L12 22 3.500 12z"/><path d="M3.500 12l8.500 3 8.500-3M12 2v13M12 15v7"/>',
  nova: '<path d="M12 2.500l9 6.500-3.400 10.700H6.400L3 9z"/><path d="M12 8l4 3-1.500 4.500h-5L8 11zM12 2.500V8M21 9l-5 2M17.600 19.700l-3.100-4.200M6.400 19.700l3.100-4.200M3 9l5 2"/>',
  spectra: '<path d="M4 7l8-4 8 4-8 4z"/><path d="M4 7v10l8 4 8-4V7M12 11v10"/>',
  attack: '<path d="M12 2.500l8.200 4.750v9.500L12 21.500l-8.200-4.750v-9.500z"/><path d="M12 7.500v9M8 11l4-3.500 4 3.500"/>',
  hull: '<path d="M12 2.500l8 3v6c0 5-3.500 8.500-8 10-4.500-1.500-8-5-8-10v-6z"/>',
  thrust: '<path d="M4 6l6 6-6 6M12 6l6 6-6 6"/>',
  collect: '<circle cx="12" cy="12" r="2.500"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/><path d="M9.500 4.500L12 7l2.500-2.500M9.500 19.500L12 17l2.500 2.500"/>',
  analyze: '<path d="M3 20l5-7 4 3 8-12"/><path d="M15 4h5v5M3 21.500h18"/>',
  mining: '<path d="M7 4h10l4 8-4 8H7l-4-8z"/><path d="M9.500 8h5l2 4-2 4h-5l-2-4z"/>',
  drive: '<path d="M4.500 18a10 10 0 1 1 15 0"/><path d="M12 14l4.500-5.500"/><circle cx="12" cy="14" r="1.800"/>',
  luck: '<path d="M12 2l2.500 7.500L22 12l-7.500 2.500L12 22l-2.500-7.500L2 12l7.500-2.500z"/>',
  reroll: '<path d="M4 10a8.500 8.500 0 0 1 15-3l1.500 2M20 14a8.500 8.500 0 0 1-15 3l-1.500-2"/><path d="M20.500 4v5h-5M3.500 20v-5h5"/>',
  banish: '<circle cx="12" cy="12" r="9"/><path d="M5.800 5.800l12.400 12.400"/>',
  reboot: '<path d="M12 3v8"/><path d="M7 6a8.500 8.500 0 1 0 10 0"/>',
  repair: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
  limit: '<path d="M12 2l3 7 7 .6-5.300 4.700L18.300 21.500 12 17.500l-6.300 4 1.600-7.200L2 9.600 9 9z"/>',
};

export function icon(id: IconId): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${PATHS[id]}</svg>`;
}

export const SOUND_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 9.500v5h3.500L12 19V5L7.500 9.500z"/><path d="M15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/></svg>';
export const SOUND_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 9.500v5h3.500L12 19V5L7.500 9.500z"/><path d="M16 9.500l5 5M21 9.500l-5 5"/></svg>';
export const PAUSE_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h3.500v14H7zM13.500 5H17v14h-3.500z"/></svg>';

const line = (body: string): string =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${body}</svg>`;
export const TROPHY = line('<path d="M7 3h10v6a5 5 0 0 1-10 0zM7 5H3.500c0 4 1.500 5.500 4 5.500M17 5h3.500c0 4-1.500 5.500-4 5.500M12 14v4M8 21h8M9.500 18h5"/>');
export const CORE_ICON = '<svg class="core-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M7 4h10l4.500 8L17 20H7l-4.500-8z"/><path d="M10 9h4l1.700 3-1.700 3h-4l-1.700-3z" fill="currentColor"/></svg>';
export const BOOK = line('<path d="M4 4.500c3-1 6-.5 8 1.500 2-2 5-2.500 8-1.500V19c-3-1-6-.5-8 1.500-2-2-5-2.500-8-1.500zM12 6v14.500"/>');
export const FLASK = line('<path d="M9.500 3h5M10.500 3v6L4.500 19a1.500 1.500 0 0 0 1.300 2h12.400a1.500 1.500 0 0 0 1.300-2l-6-10V3M7.500 14.500h9"/>');
export const GEAR = line('<circle cx="12" cy="12" r="3.200"/><path d="M12 2.500v3.300M12 18.200v3.300M2.500 12h3.300M18.200 12h3.300M5.300 5.300l2.300 2.300M16.400 16.400l2.300 2.300M18.700 5.300l-2.300 2.300M7.600 16.400l-2.300 2.300"/>');
export const LOCK = line('<path d="M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3"/>');
