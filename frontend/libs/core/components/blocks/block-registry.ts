import { isPlatformBrowser, isPlatformServer } from '@angular/common';
import {
  type EnvironmentProviders,
  Injectable,
  InjectionToken,
  PLATFORM_ID,
  TransferState,
  type Type,
  inject,
  makeEnvironmentProviders,
  makeStateKey,
  provideAppInitializer,
  reflectComponentType,
} from '@angular/core';

import { type BlockComponent } from './block';
import { ImageBlock } from './image-block';
import { TextBlock } from './text-block';

/** An eager component, or a loader resolved once per type when a renderer first needs it. */
export type BlockRegistration =
  | Type<BlockComponent>
  | (() => Promise<Type<BlockComponent>>)
  | {
      readonly loadComponent: () => Promise<Type<BlockComponent>>;
      /** Translation keys in the project's admin catalogue, prefixed with `project.`. */
      readonly labelKey?: string;
      readonly descriptionKey?: string;
    };

type BlockComponents = Readonly<Record<string, BlockRegistration>>;

function eagerComponent(registration: BlockRegistration): Type<BlockComponent> | null {
  return typeof registration === 'function' &&
    reflectComponentType(registration as Type<BlockComponent>) !== null
    ? (registration as Type<BlockComponent>)
    : null;
}

/**
 * How a build-out block sits in the page frame. Without a frame a block stays in the reading column (the default of
 * every block, core ones included). `wide` uses the wide content column; `band` spans the full width of the page on a
 * surface role (`muted`, `dark`, or `alternate`: muted and plain bands in turn) while its content stays on the
 * content column. `head` places the block in the head of the page, under the lead (the action buttons of a page); only
 * a managed Page does that, elsewhere it stays in the reading column.
 */
export type BlockFrame =
  | { readonly span: 'head' }
  | { readonly span: 'wide' }
  | { readonly span: 'band'; readonly tone: 'muted' | 'dark' | 'alternate' };

type BlockFrames = Readonly<Record<string, BlockFrame>>;

const PROJECT_BLOCK_FRAMES = new InjectionToken<readonly BlockFrames[]>('PROJECT_BLOCK_FRAMES');

const PROJECT_BLOCK_COMPONENTS = new InjectionToken<readonly BlockComponents[]>(
  'PROJECT_BLOCK_COMPONENTS',
);

const HYDRATION_BLOCK_TYPES = makeStateKey<readonly string[]>('bx-block-types');

/** Resolve the SSR block chunks before Angular can claim or clean up their dehydrated views. */
export function provideBlockHydration(): EnvironmentProviders {
  return provideAppInitializer(() => {
    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
    const state = inject(TransferState);
    const types = state.get(HYDRATION_BLOCK_TYPES, []);
    state.remove(HYDRATION_BLOCK_TYPES);
    // Contact, legal and style-guide pages must keep their ordinary synchronous bootstrap. Only an SSR
    // block chunk needs this barrier; do not instantiate the registry or return Promise.all([]) otherwise.
    if (types.length === 0) return;
    const registry = inject(BlockRegistry);
    return Promise.all(types.map(type => registry.resolve(type)));
  });
}

/** The components of the core catalog; their names are fixed by the starter and never change (R-32-04). */
const CORE_BLOCKS: BlockComponents = {
  text: TextBlock,
  image: ImageBlock,
  gallery: { loadComponent: () => import('./gallery-block').then(m => m.GalleryBlock) },
  textImage: { loadComponent: () => import('./text-image-block').then(m => m.TextImageBlock) },
  quote: { loadComponent: () => import('./quote-block').then(m => m.QuoteBlock) },
  cta: { loadComponent: () => import('./cta-block').then(m => m.CtaBlock) },
  embed: { loadComponent: () => import('./embed-block').then(m => m.EmbedBlock) },
};

/**
 * Registers the components of the block types a build-out defines (R-32-04): `provideBlockComponents({ 'x-hero':
 * { loadComponent: () => import('./hero-block').then(m => m.HeroBlock) } })` in the project's `blocks/index.ts`.
 * Eager component classes and bare loader functions also work (`BlockRegistration`). Every name needs the prefix
 * `x-` and the backend type of the same name (`App\Project\...`, tag `app.block_type`); a core name cannot be
 * replaced. The optional second argument declares the frame of a type
 * (`{ 'x-hero': { span: 'band', tone: 'dark' } }`), see `BlockFrame`.
 */
export function provideBlockComponents(
  components: BlockComponents,
  frames: BlockFrames = {},
): EnvironmentProviders {
  for (const name of Object.keys(components)) {
    if (!/^x-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
      throw new Error(`Block component "${name}": a build-out block type is named x-<name>.`);
    }
  }

  for (const name of Object.keys(frames)) {
    if (!Object.hasOwn(components, name)) {
      throw new Error(
        `Block frame "${name}": register the component of the type in the same call.`,
      );
    }
  }

  return makeEnvironmentProviders([
    { provide: PROJECT_BLOCK_COMPONENTS, useValue: components, multi: true },
    { provide: PROJECT_BLOCK_FRAMES, useValue: frames, multi: true },
  ]);
}

/** Maps a block type name to its component: core first, then the registered build-out components. */
@Injectable({ providedIn: 'root' })
export class BlockRegistry {
  private readonly transfer = inject(TransferState);
  private readonly server = isPlatformServer(inject(PLATFORM_ID));
  private readonly loaded = new Map<string, Type<BlockComponent>>();
  private readonly loading = new Map<string, Promise<Type<BlockComponent> | null>>();
  private readonly warned = new Set<string>();
  private readonly components: BlockComponents = Object.assign(
    {},
    ...(inject(PROJECT_BLOCK_COMPONENTS, { optional: true }) ?? []),
    CORE_BLOCKS,
  ) as BlockComponents;

  private readonly frames: BlockFrames = Object.assign(
    {},
    ...(inject(PROJECT_BLOCK_FRAMES, { optional: true }) ?? []),
  ) as BlockFrames;

  /** The frame a build-out type declares; `null` (the default, and always for core blocks) is the reading column. */
  public frame(type: string): BlockFrame | null {
    return Object.hasOwn(this.frames, type) && !Object.hasOwn(CORE_BLOCKS, type)
      ? (this.frames[type] ?? null)
      : null;
  }

  public component(type: string): Type<BlockComponent> | null {
    const registration = Object.hasOwn(this.components, type) ? this.components[type] : undefined;

    return (
      this.loaded.get(type) ?? (registration === undefined ? null : eagerComponent(registration))
    );
  }

  /** Registered names for catalogue completeness checks, including build-out types. */
  public types(): readonly string[] {
    return Object.keys(this.components);
  }

  public has(type: string): boolean {
    return Object.hasOwn(this.components, type);
  }

  public labels(type: string): { readonly labelKey?: string; readonly descriptionKey?: string } {
    const registration = Object.hasOwn(this.components, type) ? this.components[type] : undefined;
    return typeof registration === 'object' ? registration : {};
  }

  /** Concurrent renderers share the load; a failure logs once. Only a new renderer should retry it. */
  public resolve(type: string): Promise<Type<BlockComponent> | null> {
    const component = this.component(type);
    const registration = Object.hasOwn(this.components, type) ? this.components[type] : undefined;

    if (component !== null || registration === undefined) {
      return Promise.resolve(component);
    }

    const pending = this.loading.get(type);

    if (pending !== undefined) {
      return pending;
    }

    const load =
      typeof registration === 'function'
        ? (registration as () => Promise<Type<BlockComponent>>)
        : registration.loadComponent;
    const promise = Promise.resolve()
      .then(load)
      .then(component => {
        this.loaded.set(type, component);
        if (this.server) {
          this.transfer.set(HYDRATION_BLOCK_TYPES, [...this.loaded.keys()]);
        }

        return component;
      })
      .catch(() => {
        if (!this.warned.has(type)) {
          this.warned.add(type);
          console.warn(`Block type "${type}" could not be loaded; it is not rendered.`);
        }

        return null;
      })
      .finally(() => this.loading.delete(type));

    this.loading.set(type, promise);

    return promise;
  }
}
