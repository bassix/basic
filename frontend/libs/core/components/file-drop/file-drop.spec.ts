import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';
import { replay } from '../../testing/replay';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { FileDrop } from './file-drop';

describe('FileDrop', () => {
  it.each([false, true])(
    'emits picked and dropped files only when enabled (disabled: %s)',
    async disabled => {
      TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
      await useLanguage();
      const fixture = TestBed.createComponent(FileDrop);
      for (const [name, value] of Object.entries({
        chooseLabel: 'Choose files',
        dropLabel: 'Drop here',
        dropActiveLabel: 'Drop now',
        disabled,
      })) {
        fixture.componentRef.setInput(name, value);
      }
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      const input = find<HTMLInputElement>(root, 'input');
      const button = find<HTMLButtonElement>(root, 'button');
      const zone = find(root, '.drop-zone');
      expect(fixture.componentInstance.size()).toBe('md');
      expect(zone.classList.contains('large')).toBe(false);
      fixture.componentRef.setInput('size', 'lg');
      fixture.detectChanges();
      expect(zone.classList.contains('large')).toBe(true);
      const file = new File(['hello'], 'hello.pdf');
      const emitted = jest.fn();
      fixture.componentInstance.filesChosen.subscribe(emitted);
      const click = jest.spyOn(input, 'click');
      button.click();
      expect(click).toHaveBeenCalledTimes(disabled ? 0 : 1);
      expect(button.disabled).toBe(disabled);
      expect(input.hidden).toBe(true);
      Object.defineProperty(input, 'files', { value: [file] });
      input.dispatchEvent(new Event('change'));
      const drop = new Event('drop', { cancelable: true });
      Object.defineProperty(drop, 'dataTransfer', { value: { files: [file] } });
      zone.dispatchEvent(drop);
      expect(drop.defaultPrevented).toBe(true);
      expect(emitted.mock.calls).toEqual(disabled ? [] : [[[file]], [[file]]]);
      zone.dispatchEvent(new Event('drop', { cancelable: true }));
      expect(emitted).toHaveBeenCalledTimes(disabled ? 0 : 2);
      replay(zone, new Event('dragover'));
      const replayed = new Event('drop');
      Object.defineProperty(replayed, 'dataTransfer', { value: { files: [file] } });
      replay(zone, replayed);
      expect(emitted).toHaveBeenCalledTimes(disabled ? 0 : 3);
      if (!disabled) expect(root.ownerDocument.activeElement).toBe(button);
    },
  );
});
