/** The non-empty trimmed lines of a text, each kept once in order of first appearance. */
export function lines(text: string): string[] {
  const trimmed = text.split("\n").map((l) => l.trim());
  return [...new Set(trimmed.filter((l) => l !== ""))];
}

/**
 * The value to send for a card's text field: null leaves tsk's value alone, and an empty string clears
 * the one it has.
 */
export function fieldValue(text: string, stored: string | null | undefined): string | null {
  const value = text.trim();
  return value === "" && !stored ? null : value;
}

/** The entries to send for a card's list field. One empty entry clears the list tsk has. */
export function listValue(text: string, stored: string[] | undefined): string[] {
  const entries = lines(text);
  return entries.length === 0 && stored !== undefined && stored.length > 0 ? [""] : entries;
}
