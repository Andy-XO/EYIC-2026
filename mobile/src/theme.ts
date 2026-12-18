/**
 * Interface constants, all of them driven by where this is used: outdoors,
 * one-handed, on a cheap screen, by someone who may not read.
 *
 * Minimum touch target 56, because the user may be wearing gloves. Numerals are
 * the largest thing on any screen. Colour is never the only signal: every state
 * also carries an icon and a word.
 */

export const C = {
  bg: '#F6F4EF',
  card: '#FFFFFF',
  ink: '#16130E',
  muted: '#4A443A',
  line: '#D9D3C6',
  brand: '#1F6F43',
  brandDark: '#14492C',
  amber: '#B06A00',
  red: '#A42020',
  ok: '#EAF4EE',
  warn: '#FFF4E0',
  bad: '#FBEAEA',
} as const;

export const S = {
  touch: 56,
  radius: 14,
  gap: 10,
  pad: 14,
} as const;
