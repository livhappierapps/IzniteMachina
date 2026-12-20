/**
 * Brand theme shared by all of Liv's apps: cyberpunk neon.
 *
 * LOCKED PAIRS (enforced by `checkLockedPairs` and the test suite):
 *   - purple never appears without gold
 *   - pink never appears without turquoise
 */
export const palette = {
  void: "#07040F",
  night: "#0E0A1F",
  panel: "#161130",
  line: "#2A2150",
  text: "#F4F1FF",
  textDim: "#A79FCC",
  pink: "#FF2EA6",
  turquoise: "#00F0DC",
  gold: "#FFC83D",
  purple: "#9B5CFF",
  danger: "#FF5468",
} as const;

export type PaletteKey = keyof typeof palette;

/** Semantic tokens. Each accent that uses pink/purple names its partner. */
export const theme = {
  background: palette.void,
  surface: palette.night,
  card: palette.panel,
  border: palette.line,
  text: palette.text,
  textMuted: palette.textDim,
  primary: palette.turquoise,
  onPrimary: palette.void,
  accent: palette.gold,
  danger: palette.danger,
  /** Primary button: pink fill, turquoise glow/border. */
  buttonHot: { fill: palette.pink, edge: palette.turquoise, text: palette.void },
  /** Highlight chips: purple fill, gold edge/text. */
  chipRoyal: { fill: palette.purple, edge: palette.gold, text: palette.gold },
  /** Background glow gradient: purple -> gold, never purple alone. */
  glow: [palette.purple, palette.gold] as const,
  /** Hero gradient: pink -> turquoise. */
  hero: [palette.pink, palette.turquoise] as const,
  radius: { sm: 8, md: 14, lg: 22 },
  space: (n: number) => n * 4,
} as const;

const PAIRS: Array<[PaletteKey, PaletteKey]> = [
  ["purple", "gold"],
  ["pink", "turquoise"],
];

/**
 * Given the colours used together in one component, return the broken rules.
 * Use it in reviews and tests for any new component or asset palette.
 */
export function checkLockedPairs(colors: readonly string[]): string[] {
  const used = new Set(colors.map((c) => c.toUpperCase()));
  return PAIRS.filter(([a, b]) => used.has(palette[a].toUpperCase()) && !used.has(palette[b].toUpperCase())).map(
    ([a, b]) => `${a} used without ${b}`,
  );
}

/** Walk any nested token object and collect hex strings per group. */
export function groupsOf(tokens: Record<string, unknown>): string[][] {
  const out: string[][] = [];
  for (const v of Object.values(tokens)) {
    if (Array.isArray(v)) out.push(v.filter((x): x is string => typeof x === "string"));
    else if (v && typeof v === "object") out.push(Object.values(v).filter((x): x is string => typeof x === "string"));
    else if (typeof v === "string") out.push([v]);
  }
  return out;
}
