import type { Path } from "./outline";

/** An SVG path `d` attribute for a drawing path (coordinates in cm, as given). */
export function pathToSvg(path: Path): string {
  return path
    .map((c) => {
      switch (c.op) {
        case "M":
        case "L":
          return `${c.op}${c.x} ${c.y}`;
        case "Q":
          return `Q${c.cx} ${c.cy} ${c.x} ${c.y}`;
        case "C":
          return `C${c.c1x} ${c.c1y} ${c.c2x} ${c.c2y} ${c.x} ${c.y}`;
        case "Z":
          return "Z";
      }
    })
    .join(" ");
}
