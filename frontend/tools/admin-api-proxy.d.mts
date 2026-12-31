import { type IncomingMessage, type ServerResponse } from 'node:http';
import { type URL } from 'node:url';

export function proxyAdminApi(
  incoming: IncomingMessage,
  outgoing: ServerResponse,
  backend: URL,
  options?: { publicMedia?: boolean }
): void;
