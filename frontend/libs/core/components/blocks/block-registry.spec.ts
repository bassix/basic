import { ApplicationInitStatus, makeStateKey, PLATFORM_ID, TransferState } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { BlockRegistry, provideBlockComponents, provideBlockHydration } from './block-registry';
import { ImageBlock } from './image-block';
import { TextBlock } from './text-block';

const types = makeStateKey<readonly string[]>('bx-block-types');

describe('block hydration bootstrap', () => {
  it('renders text and the first image without waiting for any chunk', () => {
    const registry = TestBed.inject(BlockRegistry);
    expect(registry.component('text')).toBe(TextBlock);
    expect(registry.component('image')).toBe(ImageBlock);
  });

  it('transfers only successfully loaded types from this server request', async () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'server' },
        provideBlockComponents({ 'x-lazy': () => Promise.resolve(TextBlock) }),
      ],
    });
    const registry = TestBed.inject(BlockRegistry);
    await Promise.all([
      registry.resolve('x-lazy'),
      registry.resolve('x-lazy'),
      registry.resolve('unknown'),
    ]);
    expect(TestBed.inject(TransferState).get(types, [])).toEqual(['x-lazy']);
  });

  it('holds bootstrap until the SSR types are ready, without loading unrelated types', async () => {
    let finish: (component: typeof TextBlock) => void = () => undefined;
    const load = jest.fn(
      () =>
        new Promise<typeof TextBlock>(resolve => {
          finish = resolve;
        }),
    );
    const unrelated = jest.fn(() => Promise.resolve(TextBlock));
    const state = new TransferState();
    state.set(types, ['x-lazy', 'x-lazy']);
    TestBed.configureTestingModule({
      providers: [
        { provide: TransferState, useValue: state },
        provideBlockComponents({ 'x-lazy': load, 'x-unrelated': unrelated }),
        provideBlockHydration(),
      ],
    });
    const init = TestBed.inject(ApplicationInitStatus);
    await Promise.resolve();
    expect(init.done).toBe(false);
    expect(state.hasKey(types)).toBe(false);
    expect(load).toHaveBeenCalledTimes(1);
    expect(unrelated).not.toHaveBeenCalled();
    finish(TextBlock);
    await init.donePromise;
    expect(TestBed.inject(BlockRegistry).component('x-lazy')).toBe(TextBlock);
    expect(init.done).toBe(true);
  });

  it('leaves non-block routes synchronous and never constructs their block registry', async () => {
    const createRegistry = jest.fn(() => {
      throw new Error('A non-block route must not construct the registry');
    });
    TestBed.configureTestingModule({
      providers: [{ provide: BlockRegistry, useFactory: createRegistry }, provideBlockHydration()],
    });
    const init = TestBed.inject(ApplicationInitStatus);
    expect(init.done).toBe(true);
    await init.donePromise;
    expect(createRegistry).not.toHaveBeenCalled();
  });
});
