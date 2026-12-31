import { type IncomingMessage, type ServerResponse } from 'node:http';
import { type URL } from 'node:url';

export function serveNativeMedia(req: IncomingMessage, res: ServerResponse, backend?: URL): boolean;
export function mediaUpstream(env: Record<string, string | undefined>): URL | undefined;
