/** Theme is an application preference, independent of route or data mode. */
export function initializeTheme() {
  const button = document.getElementById("theme");
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  let preference = null;
  try {
    preference = localStorage.getItem("mcr.theme");
  } catch {
    /* Storage may be unavailable. */
  }
  if (!["light", "dark"].includes(preference)) preference = null;
  function apply(theme) {
    document.documentElement.dataset.theme = theme;
    const next = theme === "light" ? "Dark theme" : "Light theme";
    button.querySelector("span").textContent = next;
    button.setAttribute("aria-label", `Switch to ${next.toLowerCase()}`);
    button.setAttribute("aria-pressed", String(theme === "light"));
    button.title = `Current: ${theme === "light" ? "light" : "dark"}`;
  }
  apply(preference || (system.matches ? "dark" : "light"));
  button.addEventListener("click", () => {
    preference = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    try {
      localStorage.setItem("mcr.theme", preference);
    } catch {
      /* Keep preference for this page. */
    }
    apply(preference);
  });
  system.addEventListener("change", () => {
    if (!preference) apply(system.matches ? "dark" : "light");
  });
}
