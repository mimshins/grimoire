/**
 * Reads from a PDF which page every linked id is on. Chrome cannot print the
 * number of a page that a link leads to, so `scripts/build-pdf.ts` prints once,
 * reads the numbers here, writes them in, and prints again.
 *
 * It reads only what Chrome writes: plain objects, a `/Pages` tree, and one
 * `/Dests` dictionary of `/name [page 0 R /XYZ …]`.
 */
export function pagesOf(pdf: Buffer) {
  const text = pdf.toString("latin1");
  const objects = new Map<string, string>();
  for (const [, id, body] of text.matchAll(
    /(?:^|\n)(\d+) 0 obj\s([\s\S]*?)\n?(?:endobj|stream\r?\n)/g,
  )) {
    objects.set(id, body);
  }

  const root = [...objects.values()].find(body =>
    /\/Type\s*\/Catalog/.test(body),
  );
  const start = /\/Pages (\d+) 0 R/.exec(root ?? "")?.[1];
  if (!start) throw new Error("this PDF has no page tree that can be read");
  const numbers = new Map<string, number>();
  const visit = (id: string) => {
    const kids = /\/Kids\s*\[([^\]]*)\]/.exec(objects.get(id) ?? "")?.[1];
    if (kids === undefined) numbers.set(id, numbers.size + 1);
    else for (const [, kid] of kids.matchAll(/(\d+) 0 R/g)) visit(kid);
  };
  visit(start);

  const dests = /\/Dests (\d+) 0 R/.exec(root ?? "")?.[1];
  const places = new Map<string, number>();
  for (const [, name, page] of (objects.get(dests ?? "") ?? "").matchAll(
    /\/([^\s[\]/]+)\s*\[(\d+) 0 R/g,
  )) {
    const bytes = name.replace(/#([0-9a-f]{2})/gi, (_, hex) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
    places.set(
      Buffer.from(bytes, "latin1").toString("utf8"),
      numbers.get(page)!,
    );
  }
  return { places, count: numbers.size };
}
