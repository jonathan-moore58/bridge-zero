import type { IncomingMessage } from "node:http";
import { requireThat, object } from "./v2.ts";
const limit = 4096;
export function keys(input: Record<string, unknown>, ...names: string[]) {
  requireThat(
    Object.keys(input).length === names.length && names.every((k) => Object.hasOwn(input, k)),
    400,
    "Unexpected request fields.",
  );
}
export async function read(req: IncomingMessage) {
  requireThat(req.headers["content-type"]?.split(";")[0] === "application/json", 415, "JSON required.");
  requireThat(Number(req.headers["content-length"] ?? 0) <= limit, 413, "Request too large.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    requireThat(size <= limit, 413, "Request too large.");
    chunks.push(chunk);
  }
  let data: unknown;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {}
  requireThat(object(data), 400, "Expected a JSON object.");
  return data;
}
