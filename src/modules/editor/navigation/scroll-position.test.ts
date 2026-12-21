import { describe, expect, it, vi } from 'vitest';
import { createCodeMirrorScrollSurface, createPreviewScrollSurface, normalizeScrollPosition } from './scroll-position';

describe('normalizeScrollPosition', () => {
  it('clamps the logical document position to its line range', () => {
    expect(normalizeScrollPosition({ line: -4, offset: 0.4 }, 10)).toEqual({ line: 0, offset: 0 });
    expect(normalizeScrollPosition({ line: 3, offset: 1.5 }, 10)).toEqual({ line: 4, offset: 0 });
    expect(normalizeScrollPosition({ line: 30, offset: 0 }, 10)).toEqual({ line: 9, offset: 1 });
  });

  it('preserves fractional position within a line', () => {
    expect(normalizeScrollPosition({ line: 45, offset: 0.25 }, 100)).toEqual({ line: 45, offset: 0.25 });
  });
});

describe('createPreviewScrollSurface', () => {
  it('maps a logical document line to the corresponding preview position', () => {
    const element = document.createElement('article');
    Object.defineProperties(element, {
      scrollHeight: { value: 1100, configurable: true },
      clientHeight: { value: 100, configurable: true },
      scrollTop: { value: 0, writable: true, configurable: true },
    });
    element.getBoundingClientRect = () => ({ top: 0, bottom: 100, height: 100 } as DOMRect);
    const content = Array.from({ length: 10 }, (_, index) => `Line ${index + 1}`).join('\n');
    const surface = createPreviewScrollSurface(element, content);

    surface.scrollToPosition({ line: 5, offset: 0 });

    expect(element.scrollTop).toBe(500);
    expect(surface.readPosition()).toEqual({ line: 5, offset: 0 });
  });

  it('uses rendered paragraph boundaries to map documents without headings or images', () => {
    const element = document.createElement('article');
    element.innerHTML = '<p>First paragraph</p><p>Second paragraph</p><p>Third paragraph</p>';
    Object.defineProperties(element, {
      scrollHeight: { value: 600, configurable: true },
      clientHeight: { value: 100, configurable: true },
      scrollTop: { value: 0, writable: true, configurable: true },
    });
    element.getBoundingClientRect = () => ({ top: 0, bottom: 100, height: 100 } as DOMRect);
    const paragraphs = Array.from(element.querySelectorAll('p'));
    paragraphs.forEach((paragraph, index) => {
      const top = [0, 150, 300][index];
      paragraph.getBoundingClientRect = () => ({
        top: top - element.scrollTop,
        bottom: top + 100 - element.scrollTop,
        height: 100,
      } as DOMRect);
    });
    const content = 'First paragraph\n\nSecond paragraph\n\nThird paragraph';
    const surface = createPreviewScrollSurface(element, content);

    surface.scrollToPosition({ line: 2, offset: 0 });

    expect(element.scrollTop).toBe(150);
    expect(surface.readPosition()).toEqual({ line: 2, offset: 0 });
  });

  it('maps the height of an image block instead of treating it as one preview line', () => {
    const element = document.createElement('article');
    element.innerHTML = '<img src="image.png">';
    Object.defineProperties(element, {
      scrollHeight: { value: 1100, configurable: true },
      clientHeight: { value: 100, configurable: true },
      scrollTop: { value: 0, writable: true, configurable: true },
    });
    element.getBoundingClientRect = () => ({ top: 0, bottom: 100, height: 100 } as DOMRect);
    const image = element.querySelector('img')!;
    image.getBoundingClientRect = () => ({ top: 400 - element.scrollTop, bottom: 800 - element.scrollTop, height: 400 } as DOMRect);
    const content = 'First line\nSecond line\n![image](image.png)\nFourth line\nFifth line';
    const surface = createPreviewScrollSurface(element, content);

    surface.scrollToPosition({ line: 2, offset: 0.5 });
    expect(element.scrollTop).toBe(600);

    element.scrollTop = 600;
    expect(surface.readPosition()).toEqual({ line: 2, offset: 0.5 });
  });
});

describe('Preview scroll surface layout observation', () => {
  it('notifies subscribers when an image loads or an observed element changes size', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
    const observers: Array<{ callback: ResizeObserverCallback; disconnect: ReturnType<typeof vi.fn> }> = [];

    class MockResizeObserver {
      disconnect = vi.fn();
      observe = vi.fn();
      unobserve = vi.fn();

      constructor(callback: ResizeObserverCallback) {
        observers.push({ callback, disconnect: this.disconnect });
      }
    }

    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      writable: true,
      value: MockResizeObserver,
    });

    try {
      const element = document.createElement('article');
      const image = document.createElement('img');
      element.append(image);
      const surface = createPreviewScrollSurface(element, 'Text\n![image](image.png)');
      const listener = vi.fn();
      const unsubscribe = surface.subscribe(listener);

      image.dispatchEvent(new Event('load'));
      observers[0].callback([], observers[0] as unknown as ResizeObserver);

      expect(listener).toHaveBeenCalledTimes(2);
      expect(listener).toHaveBeenCalledWith('layout');
      unsubscribe();
      expect(observers[0].disconnect).toHaveBeenCalledOnce();
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'ResizeObserver', originalDescriptor);
      } else {
        Reflect.deleteProperty(globalThis, 'ResizeObserver');
      }
    }
  });
});


describe('CodeMirror scroll surface settling', () => {
  it('ignores landing adjustments near the target but reports a far user scroll', () => {
    const scrollDOM = document.createElement('div');
    const lineHeight = 20;
    const view = {
      scrollDOM,
      state: {
        doc: {
          lines: 200,
          line: (number: number) => ({ from: number - 1 }),
          lineAt: (from: number) => ({ number: from + 1 }),
        },
      },
      lineBlockAt: (from: number) => ({ top: from * lineHeight, bottom: (from + 1) * lineHeight }),
      lineBlockAtHeight: (offset: number) => {
        const from = Math.floor(offset / lineHeight);
        return { from, top: from * lineHeight, bottom: (from + 1) * lineHeight };
      },
      requestMeasure: ({ read, write }: { read: () => number; write: (value: number) => void }) => write(read()),
    };
    const surface = createCodeMirrorScrollSurface(view as never);
    const listener = vi.fn();
    const unsubscribe = surface.subscribe(listener);

    surface.scrollToPosition({ line: 10, offset: 0 });
    // CodeMirror's own landing adjustment, a few lines from the target.
    scrollDOM.scrollTop = 12 * lineHeight;
    scrollDOM.dispatchEvent(new Event('scroll'));
    expect(listener).not.toHaveBeenCalled();

    // The user jumps far away while the programmatic scroll is settling.
    scrollDOM.scrollTop = 100 * lineHeight;
    scrollDOM.dispatchEvent(new Event('scroll'));
    expect(listener).toHaveBeenCalledWith('scroll');

    unsubscribe();
  });
});
