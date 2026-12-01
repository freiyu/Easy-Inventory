/** Width of a stock bar in percent: the minimum sits in the middle, so twice the minimum fills it. */
export function stockFill(stock: number, minimum: number): number {
  if (stock <= 0) return 0;
  if (minimum <= 0) return 100;
  return Math.min(100, (stock / (2 * minimum)) * 100);
}
