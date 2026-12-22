export type Transport = (request: Request) => Promise<Response>;
export const loginPath = "/api/auth/login-by-signature";
export const quotePath = "/api/bridge/v2/fee-quotes";
export const orderPath = "/api/bridge/v2/requests";
export class Problem extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function requireThat(
  condition: unknown,
  status = 502,
  message = "Unexpected iBridge response.",
): asserts condition {
  if (!condition) throw new Problem(status, message);
}
type Json = Record<string, unknown>;
export function object(x: unknown): x is Json {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
