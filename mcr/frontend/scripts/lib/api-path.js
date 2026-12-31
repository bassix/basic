// Keep the classic UI's requests in its own API when served through the Docker /mcr/ proxy.
export function apiPath(path, pathname = globalThis.location?.pathname ?? "/") {
  return (pathname.startsWith("/mcr/") ? "/mcr" : "") + path;
}
