/**
 * The 15 pastel tile colours from the design (tokens in globals.css). The
 * backend's `tile_tone` uses the same names (CONTRACTS.md F-13).
 */
export const TILE_TONES = {
  green: "bg-tile-green",
  rose: "bg-tile-rose",
  lilac: "bg-tile-lilac",
  lime: "bg-tile-lime",
  mango: "bg-tile-mango",
  avocado: "bg-tile-avocado",
  lemon: "bg-tile-lemon",
  maize: "bg-tile-maize",
  rice: "bg-tile-rice",
  wheat: "bg-tile-wheat",
  sky: "bg-tile-sky",
  shell: "bg-tile-shell",
  lake: "bg-tile-lake",
  peach: "bg-tile-peach",
  mint: "bg-tile-mint",
} as const;

export type TileTone = keyof typeof TILE_TONES;
