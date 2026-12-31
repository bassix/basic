// Links into Gitea, shared by the views. Links go only below GITEA_URL with https.
import { el } from "./dom.js";

// giteaLink builds a link below the Gitea base address; anything that is not https or leaves it becomes plain text.
export function giteaLink(gitea, path, text) {
  try {
    const base = new URL(gitea?.base_url ?? "");
    const target = new URL(`${base.origin}/${gitea.repository}/${path}`);
    if (base.protocol !== "https:" || target.origin !== base.origin) throw new Error("foreign");
    return el("a", { text, attrs: { href: target.href, target: "_blank", rel: "noreferrer noopener" } });
  } catch {
    return el("span", { text });
  }
}
