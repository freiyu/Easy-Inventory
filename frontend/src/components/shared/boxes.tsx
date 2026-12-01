// The isometric stack of boxes on the sign-in side panel. Decoration only. Back to front, each box by the centre of its top face.
const BOXES = [
  [189.1, 37.4],
  [126.5, 146.2],
  [252.3, 146.2],
  [189.1, 182.3],
  [63.2, 255.1],
  [314.9, 255.1],
  [126.5, 291.1],
  [252.3, 291.1],
] as const;
const W = 61.2, T = 35.4, H = 72.8;

export function Boxes({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 378 402" aria-hidden="true" className={className}>
      <g className="stroke-success-soft" strokeWidth="4" strokeLinejoin="round">
        {BOXES.map(([x, y]) => (
          <g key={`${x}-${y}`}>
            <path className="fill-card" d={`M${x} ${y - T}L${x + W} ${y}L${x} ${y + T}L${x - W} ${y}Z`} />
            <path className="fill-fill-safe" d={`M${x - W} ${y}L${x} ${y + T}L${x} ${y + T + H}L${x - W} ${y + H}Z`} />
            <path className="fill-box-right" d={`M${x + W} ${y}L${x} ${y + T}L${x} ${y + T + H}L${x + W} ${y + H}Z`} />
          </g>
        ))}
      </g>
    </svg>
  );
}
