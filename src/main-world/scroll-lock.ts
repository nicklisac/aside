/**
 * MAIN-world scroll suppression script (run_at: document_start).
 * Intercepts Angular programmatic scrolling while an inline prompt is active.
 */
(() => {
  const FLAG = '__asideScrollLockInstalled';
  const win = window as unknown as Record<string, unknown>;
  if (win[FLAG]) return;
  win[FLAG] = true;

  const isLocked = (): boolean => {
    const ds = document.documentElement?.dataset;
    return ds?.asideScrollLock === '1' && ds?.asideUserScrolling !== '1';
  };

  const isScrollerOrChild = (el: Element | null): boolean => {
    if (!el || !(el instanceof Element)) return false;
    if ((el as HTMLElement).dataset?.asideScroller === '1') return true;
    return Boolean(el.closest('[data-aside-scroller="1"]'));
  };

  const origScrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (
    this: Element,
    arg?: boolean | ScrollIntoViewOptions,
  ): void {
    if (isLocked() && isScrollerOrChild(this)) return;
    return origScrollIntoView.call(this, arg);
  };

  const origScrollTo = Element.prototype.scrollTo;
  Element.prototype.scrollTo = function (
    this: Element,
    ...args: unknown[]
  ): void {
    if (isLocked() && isScrollerOrChild(this)) return;
    return (origScrollTo as (...a: unknown[]) => void).apply(this, args);
  };

  const origScrollBy = Element.prototype.scrollBy;
  Element.prototype.scrollBy = function (
    this: Element,
    ...args: unknown[]
  ): void {
    if (isLocked() && isScrollerOrChild(this)) return;
    return (origScrollBy as (...a: unknown[]) => void).apply(this, args);
  };

  const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
  if (desc?.set && desc.get) {
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      enumerable: desc.enumerable ?? true,
      get: desc.get,
      set(this: Element, value: number) {
        if (isLocked() && (this as HTMLElement).dataset?.asideScroller === '1') {
          return;
        }
        desc.set!.call(this, value);
      },
    });
  }
})();

export {};
