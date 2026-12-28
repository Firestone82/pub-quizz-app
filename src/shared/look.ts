/** Colours of the pages. The values are in base.css, under the same names. */
export const THEMES = ['forest', 'night', 'wine', 'violet', 'amber', 'slate'] as const;
export type Theme = (typeof THEMES)[number];
export type Mode = 'light' | 'dark';

export const isTheme = (v: unknown): v is Theme => THEMES.includes(v as Theme);
export const isMode = (v: unknown): v is Mode => v === 'light' || v === 'dark';
