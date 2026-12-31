import type { APIRequestContext, TestInfo } from '@playwright/test';

interface ModuleState {
  id: string;
  available: boolean;
  active: boolean;
}

/** A project may lack it. The starter has it: there a skip would hide a fault, so it is an error. */
function lacking(testInfo: TestInfo, reason: string): string {
  if (testInfo.config.metadata['buildOut'] !== true) throw new Error(`Starter coverage: ${reason}`);
  return reason;
}
export function skipInProject(testInfo: TestInfo, reason: string): void {
  testInfo.skip(true, lacking(testInfo, reason));
}
const missingModule = (testInfo: TestInfo, id: string): string =>
  lacking(testInfo, `module unavailable: ${id}`);

export async function readModuleStates(
  api: APIRequestContext,
  baseURL: string,
): Promise<readonly ModuleState[]> {
  const response = await api.get(new URL('/api/admin/modules', baseURL).href, { maxRedirects: 0 });
  if (response.status() !== 200) throw new Error(`Module catalogue HTTP ${response.status()}`);
  const states = (await response.json()) as ModuleState[];
  if (
    !Array.isArray(states) ||
    !states.every(
      state =>
        typeof state?.id === 'string' &&
        typeof state.available === 'boolean' &&
        typeof state.active === 'boolean',
    )
  ) {
    throw new Error('Invalid module catalogue from /api/admin/modules');
  }
  return states;
}

/** Availability is installation policy. A switchable module can be available while off. */
export function availableModule(
  states: readonly ModuleState[],
  testInfo: TestInfo,
  id: string,
): ModuleState | undefined {
  const state = states.find(module => module.id === id);
  if (state?.available === true) return state;
  missingModule(testInfo, id);
  return undefined;
}

export function skipUnavailableModule(testInfo: TestInfo, id: string): void {
  testInfo.skip(true, missingModule(testInfo, id));
}

/** Match only module-specific routes. Shared Content and E-mail routes stay in the sweep. */
export function includeAdminModuleRoute(
  route: string,
  active: readonly string[],
  testInfo: TestInfo,
): boolean {
  // On v3 sweep the guarded Comments settings URL just like its list and detail.
  const module =
    /^(?:blog(?:\/|$)|structure\/(?:categories|tags)$|content\/(?:categories|tags|posts|blog-settings)$)/.test(
      route,
    )
      ? 'blog'
      : /^newsletter(?:\/|$)/.test(route)
        ? 'newsletter'
        : route === 'statistics'
          ? 'statistics'
          : /^(customers|statistics)\/settings$/.exec(route)?.[1];
  if (module === undefined || active.includes(module)) return true;
  missingModule(testInfo, module);
  return false;
}

export async function setModuleActive(
  api: APIRequestContext,
  baseURL: string,
  id: string,
  active: boolean,
): Promise<void> {
  const response = await api.put(new URL(`/api/admin/modules/${id}`, baseURL).href, {
    // Comments keep personal data of guests: the server asks for this confirmation when the module is switched on.
    data: {
      active,
      confirmed: true,
      ...(active && id === 'comments' ? { confirmPrivacy: true } : {}),
    },
  });
  if (response.status() !== 200) throw new Error(`Module switch ${id} HTTP ${response.status()}`);
}

export async function withActiveModule(
  api: APIRequestContext,
  baseURL: string,
  testInfo: TestInfo,
  id: string,
  journey: (available: boolean) => Promise<void>,
): Promise<void> {
  const state = availableModule(await readModuleStates(api, baseURL), testInfo, id);
  if (state === undefined) {
    await journey(false);
    return;
  }

  try {
    await setModuleActive(api, baseURL, id, true);
    await journey(true);
  } finally {
    await setModuleActive(api, baseURL, id, state.active);
  }
}

/** Read the same effective module state used by public routes and the website. */
export async function requireModules(
  request: APIRequestContext,
  testInfo: TestInfo,
  required: readonly string[],
  baseURL = testInfo.project.use.baseURL,
): Promise<readonly string[]> {
  if (!baseURL) throw new Error('Module precondition requires a site URL');
  const response = await request.get(new URL('/api/site', baseURL).href, { maxRedirects: 0 });
  if (response.status() !== 200) throw new Error(`Module precondition HTTP ${response.status()}`);
  const modules = ((await response.json()) as { modules?: unknown } | null)?.modules;
  if (!Array.isArray(modules) || !modules.every(module => typeof module === 'string')) {
    throw new Error('Invalid module list from /api/site');
  }

  const missing = required.find(module => !modules.includes(module));
  if (missing === undefined) return modules;
  skipUnavailableModule(testInfo, missing);
  return modules;
}
