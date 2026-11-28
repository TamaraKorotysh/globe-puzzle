import type { Lang } from '../i18n';

export type RegionId =
  | 'europe' | 'asia' | 'africa' | 'north-america' | 'south-america'
  | 'oceania' | 'antarctica' | 'oceans' | 'world';

export type Difficulty = 'easy' | 'normal' | 'hard';
export const DIFFICULTIES: Difficulty[] = ['easy', 'normal', 'hard'];

export interface RegionSpec {
  id: RegionId;
  name: Record<Lang, string>;
  done: Record<Lang, string>;
  /** `countries.json` continent. Oceans have none. */
  continent?: string;
  /** Included even though their continent field says something else (Russia, disputed zones, remote islands). */
  extra?: string[];
  /** Left out of this region so they are not puzzles twice (the Caucasus and Cyprus stay with Europe). */
  exclude?: string[];
  /**
   * Polygons whose centre lies outside this box stay on the globe (`rest`).
   * Drops overseas scraps such as French Guiana from the Europe piece.
   */
  box?: { minLon: number; maxLon: number; minLat: number; maxLat: number };
}

export const REGIONS: RegionSpec[] = [
  {
    id: 'europe',
    name: { ru: 'Европа', en: 'Europe' },
    done: { ru: 'Европа собрана! 🎉', en: 'Europe assembled! 🎉' },
    continent: 'Europe',
    exclude: ['RUS'],
    extra: ['GEO', 'ARM', 'AZE', 'CYP', 'CYN', 'D-CRIMEA', 'D-TRANSNISTRIA', 'D-ABKHAZIA', 'D-SOSSETIA'],
    box: { minLon: -32, maxLon: 60, minLat: 34, maxLat: 82 },
  },
  {
    id: 'asia',
    name: { ru: 'Азия', en: 'Asia' },
    done: { ru: 'Азия собрана! 🎉', en: 'Asia assembled! 🎉' },
    continent: 'Asia',
    exclude: ['GEO', 'ARM', 'AZE', 'CYP', 'CYN'],
    extra: ['RUS', 'D-ARUNACHAL', 'D-KASH-IN', 'D-AKSAI', 'D-KASH-PK', 'D-GOLAN', 'MDV', 'IOT'],
  },
  {
    id: 'africa',
    name: { ru: 'Африка', en: 'Africa' },
    done: { ru: 'Африка собрана! 🎉', en: 'Africa assembled! 🎉' },
    continent: 'Africa',
    extra: ['D-WSAHARA', 'MUS', 'SYC', 'SHN'],
  },
  {
    id: 'north-america',
    name: { ru: 'Северная Америка', en: 'North America' },
    done: { ru: 'Северная Америка собрана! 🎉', en: 'North America assembled! 🎉' },
    continent: 'North America',
  },
  {
    id: 'south-america',
    name: { ru: 'Южная Америка', en: 'South America' },
    done: { ru: 'Южная Америка собрана! 🎉', en: 'South America assembled! 🎉' },
    continent: 'South America',
  },
  {
    id: 'oceania',
    name: { ru: 'Океания', en: 'Oceania' },
    done: { ru: 'Океания собрана! 🎉', en: 'Oceania assembled! 🎉' },
    continent: 'Oceania',
  },
  {
    id: 'antarctica',
    name: { ru: 'Антарктида', en: 'Antarctica' },
    done: { ru: 'Антарктида собрана! 🎉', en: 'Antarctica assembled! 🎉' },
    continent: 'Antarctica',
    extra: ['SGS', 'ATF', 'HMD'],
  },
  {
    id: 'oceans',
    name: { ru: 'Океаны', en: 'Oceans' },
    done: { ru: 'Океаны собраны! 🎉', en: 'Oceans assembled! 🎉' },
  },
  {
    id: 'world',
    name: { ru: 'Весь мир', en: 'Whole world' },
    done: { ru: 'Мир собран! 🎉', en: 'The world is assembled! 🎉' },
  },
];

export const regionById = (id: RegionId) => REGIONS.find((r) => r.id === id) ?? REGIONS[0];


/** Fired by the rotate buttons while a piece is held. Detail is radians, added to the piece's twist. */
export const PIECE_ROTATE = 'globe-piece-rotate';

export function spinPiece(radians: number) {
  window.dispatchEvent(new CustomEvent(PIECE_ROTATE, { detail: radians }));
}
