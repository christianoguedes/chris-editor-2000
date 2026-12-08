/**
 * fetch() for outside services (music catalogs, ElevenLabs). Uses the HTTP(S) proxy from
 * the environment when one is set (HTTPS_PROXY / HTTP_PROXY / NO_PROXY, as on
 * some university and company networks); Node's own fetch ignores it.
 */
import { EnvHttpProxyAgent, fetch as undiciFetch } from "undici";

let agent: EnvHttpProxyAgent | undefined;
const proxied = () => !!(process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy);

export const USER_AGENT = "chris-editor-2000 (video editor)";

export async function netFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: Uint8Array | string; signal?: AbortSignal } = {},
): Promise<Response> {
  const headers = { "user-agent": USER_AGENT, ...init.headers };
  if (!proxied()) return fetch(url, { ...init, headers } as RequestInit);
  agent ??= new EnvHttpProxyAgent();
  return (await undiciFetch(url, { ...init, headers, dispatcher: agent } as never)) as unknown as Response;
}
