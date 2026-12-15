import { inflateSync } from "node:zlib";

/** The text drawn in a pdf-lib PDF (its Flate content streams' hex strings), one line per text run. */
export function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes);
  const out: string[] = [];
  let index = 0;
  while ((index = raw.indexOf("stream", index)) !== -1) {
    const start = raw[index + 6] === 0x0d ? index + 8 : index + 7;
    const end = raw.indexOf("endstream", start);
    if (end === -1) break;
    try {
      const content = inflateSync(raw.subarray(start, end)).toString("latin1");
      for (const match of content.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
        out.push(Buffer.from(match[1] ?? "", "hex").toString("latin1"));
      }
    } catch {
      // not a Flate stream (images etc.)
    }
    index = end + "endstream".length; // past it, so its own "stream" isn't taken for the next one
  }
  return out.join("\n");
}
