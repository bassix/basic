// Literal addresses only: exposure decisions never depend on request headers or interface discovery.
import { isIP } from "node:net";

export function isLoopback(address) {
  return address === "::1" || (isIP(address) === 4 && address.startsWith("127."));
}

export const hostHeader = (address, port) => isIP(address) === 6 ? `[${address}]:${port}` : `${address}:${port}`;
