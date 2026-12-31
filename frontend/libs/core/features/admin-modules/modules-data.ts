import { type Route } from '@angular/router';
import { type AdminModule } from '@basic/api';
import { type IconName } from '@basic/components';
import {
  type AdminModuleDescriptor,
  MODULE_SETTINGS,
  policyFor,
  STARTER_ADMIN_MODULES,
} from '@basic/features/admin-layout/admin-modules';
import { pageOf } from '@basic/features/admin-layout/admin-page';
import { projectModuleName } from '@basic/features/admin-layout/project-modules';

export type ModuleSwitchState = 'on' | 'off';

export const SECTIONS = ['optional', 'project', 'platform'] as const;
export interface ModuleRow extends ModuleCard {
  readonly section: (typeof SECTIONS)[number];
  readonly requires: readonly ModuleCard[];
  readonly usedBy: readonly ModuleCard[];
  readonly icon: IconName;
}

/** The label and default answer are translation keys. Disclosures supply literal text. */
export interface ModuleFact {
  readonly label: string;
  readonly text: string;
  readonly literal?: string;
}

/** What the Modules page shows of one optional module. Every text is a translation key, never an id (R-42-03). */
export interface ModuleCard {
  readonly id: string;
  readonly name: string;
  readonly disclosure?: AdminModule['disclosure'];
  readonly state: ModuleSwitchState;
  readonly purpose: string;
  /** Empty for a module that is not switched on this page. */
  readonly facts: readonly ModuleFact[];
  /** Available optional modules use the same confirmed operation. */
  readonly switchable: boolean;
  readonly deletionRequiresPassword?: boolean;
  readonly enquiries?: boolean;
  readonly noErase?: boolean;
  readonly cascade?: string;
}

/**
 * The modules of the starter that an operator sets up in the settings, with the path of the settings page that holds
 * their subordinate preferences. Activation belongs only to Modules.
 */
const SETTINGS_PAGES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    STARTER_ADMIN_MODULES.flatMap(home => {
      const path =
        home.cardSettings ??
        (home.fixedSettings?.title ? home.fixedSettings.path.slice(1) : undefined);
      return path ? [[home.manifestId ?? home.id, path]] : [];
    }),
  ),
  ...Object.fromEntries(Object.entries(MODULE_SETTINGS).map(([id, page]) => [id, page.path])),
};

const TEXTS = 'admin.modules.';
const FACT = `${TEXTS}fact.`;
const GENERIC_NAME = 'admin.moduleNames.generic';

type Written = (key: string) => boolean;

/** The name of a module as a translation key; a module nobody named is "Module", so no id reaches the page. */
export function moduleName(id: string, written: Written): string {
  const project = projectModuleName(id);
  const key = project === undefined ? `admin.moduleNames.${id}` : `project.${project}.name`;

  return written(key) ? key : GENERIC_NAME;
}

/** Four project answers and the defaults for modules without a disclosure. */
function projectFacts(texts: string): ModuleFact[] {
  return [
    { label: `${FACT}website`, text: `${texts}facts.website` },
    { label: `${FACT}admin`, text: `${texts}facts.admin` },
    { label: `${FACT}mail`, text: `${texts}facts.mail` },
    { label: `${FACT}thirdParties`, text: `${TEXTS}noThirdParties` },
    { label: `${FACT}privacy`, text: `${TEXTS}noPrivacy` },
    { label: `${FACT}data`, text: `${texts}facts.data` },
  ];
}

function cardOf(module: AdminModule, written: Written): ModuleCard {
  const project = projectModuleName(module.id);
  const texts = `project.${project ?? ''}.`;
  const described = project !== undefined && written(`${texts}purpose`);
  const starter = policyFor(module.id);
  return {
    id: module.id,
    disclosure: module.disclosure,
    deletionRequiresPassword:
      module.deletionRequiresPassword ?? starter?.deletionRequiresPassword ?? true,
    enquiries: starter?.enquiries,
    noErase: starter?.noErase,
    cascade: starter?.cascade,
    name: moduleName(module.id, written),
    state: module.active ? 'on' : 'off',
    purpose: module.core
      ? TEXTS + 'platform.' + module.id
      : starter
        ? `${TEXTS}starter.${module.id}`
        : described
          ? `${texts}purpose`
          : `${TEXTS}fixed`,
    facts: starter ? starterFacts(module.id) : described ? projectFacts(texts) : [],
    switchable: !module.core && (!!starter || described),
  };
}

/** First-party consequences include dependencies, retained data and existing mail duties in the shared confirmation. */
function starterFacts(id: string): ModuleFact[] {
  return [
    ...(id === 'customers' ? [] : [{ label: `${FACT}website`, text: `${TEXTS}starter.${id}` }]),
    {
      label: `${FACT}admin`,
      text: id === 'customers' ? `${TEXTS}starter.customers` : `admin.moduleNames.${id}`,
    },
    {
      label: `${FACT}mail`,
      text: `${TEXTS}starter.${policyFor(id)?.noMail ? 'noMail' : id + 'Mail'}`,
    },
    { label: `${FACT}thirdParties`, text: `${TEXTS}starter.services` },
    {
      label: `${FACT}privacy`,
      text: policyFor(id)?.privacy ?? `${TEXTS}starter.privacy`,
    },
    { label: `${FACT}data`, text: `${TEXTS}starter.data` },
  ];
}

function descriptor(
  homes: readonly AdminModuleDescriptor[],
  id: string,
): AdminModuleDescriptor | undefined {
  return homes.find(
    home =>
      home.module === id || home.id === id || home.manifestId === id || home.nested?.id === id,
  );
}

/** Keep build-outs in sidebar order, then any modules without a registered home in manifest order. */
export function moduleCards(
  modules: readonly AdminModule[],
  written: Written,
  homes: readonly AdminModuleDescriptor[] = [],
): ModuleRow[] {
  const available = modules
    .filter(module => module.available)
    .map(module => ({ module, card: cardOf(module, written) }));
  const rank = (id: string): number => {
    const index = homes.findIndex(home => home.module === id);
    return index < 0 ? homes.length : index;
  };
  return available
    .map(({ module, card }): ModuleRow => {
      const requires = available
        .filter(other => module.requires?.includes(other.module.id))
        .map(other => other.card);
      return {
        ...card,
        section: module.core ? 'platform' : module.origin === 'project' ? 'project' : 'optional',
        icon: descriptor(homes, module.id)?.icon ?? 'grid_view',
        requires,
        usedBy: available
          .filter(other => other.module.requires?.includes(module.id))
          .map(other => other.card),
      };
    })
    .sort(
      (a, b) =>
        SECTIONS.indexOf(a.section) - SECTIONS.indexOf(b.section) ||
        (a.section === 'project' ? rank(a.id) - rank(b.id) : 0),
    );
}

/** What the confirmation shows: switching off also names what keeps running, and that the data stays. */
export function switchFacts(card: ModuleCard, locale = 'en'): ModuleFact[] {
  const data = card.facts.filter(fact => fact.label === `${FACT}data`);
  const disclosure = card.disclosure;
  const effects = card.facts
    .filter(fact => !data.includes(fact))
    .map(fact => {
      if (disclosure && fact.label === `${FACT}privacy`) {
        const texts = disclosure.texts;
        return { ...fact, literal: texts[locale] ?? texts['en'] ?? Object.values(texts)[0] ?? '' };
      }
      if (disclosure?.providers.length && fact.label === `${FACT}thirdParties`) {
        return { ...fact, literal: disclosure.providers.join(', ') };
      }
      return fact;
    });

  return card.state === 'off'
    ? card.id.startsWith('project_')
      ? effects
      : [...card.facts]
    : [
        ...effects,
        {
          label: `${FACT}keepsRunning`,
          text: card.id.startsWith('project_')
            ? disclosure
              ? `${TEXTS}keepsDisclosure`
              : `${TEXTS}keepsNothing`
            : `${TEXTS}starter.keepsRunning`,
        },
        ...data,
      ];
}

/** The module's subordinate settings among the admin routes: address, name and required action. */
export function moduleSettings(
  routes: readonly Route[],
  id: string,
):
  | { readonly href: string; readonly area: string; readonly permission: string | undefined }
  | undefined {
  const path = SETTINGS_PAGES[id];
  const page = pageOf(routes.find(route => path !== undefined && route.path === path) ?? {});

  return path === undefined || page === undefined
    ? undefined
    : { href: `/${path}`, area: page.title, permission: page.permission };
}

/** The first page of a module that has a home in the sidebar, with the action it needs. */
export function moduleHome(
  homes: readonly AdminModuleDescriptor[],
  id: string,
): { readonly href: string; readonly permission: string | undefined } | undefined {
  const first = descriptor(homes, id);
  const page =
    first?.nested?.id === id
      ? first.entries?.find(entry => entry.module === id)
      : (first?.opens ?? first?.entries[0]);

  return page === undefined ? undefined : { href: page.route, permission: page.permission };
}
