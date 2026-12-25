import { qrCode } from "@/lib/qr-code";

const MARGIN = 4;

/** Always dark on white: readers expect it, also in the dark theme. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const modules = qrCode(text);
  const size = modules.length + 2 * MARGIN;
  const path = modules
    .flatMap((row, y) =>
      row.map((dark, x) =>
        dark ? `M${x + MARGIN} ${y + MARGIN}h1v1h-1z` : "",
      ),
    )
    .join("");
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="w-56 max-w-full rounded-md border bg-white"
    >
      <path d={path} fill="#000" />
    </svg>
  );
}
