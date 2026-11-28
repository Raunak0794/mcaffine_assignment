/**
 * section-multi-listing.js
 *
 * Custom element: <multi-listing-section>
 * — Scoped entirely to the section's data-section-id; no global selectors.
 * — Arrow buttons scroll the list via scrollBy({ behavior: 'smooth' }).
 * — Passive scroll listener + ResizeObserver keep arrow disabled states accurate.
 * — Re-initialises on shopify:section:load; tears down on shopify:section:unload.
 * — Keyboard: Arrow keys navigate items in the scroll list; Tab moves through
 *   focusable elements naturally.
 */

class MultiListingSection extends HTMLElement {
  constructor() {
    super();
    this._scrollContainer = null;
    this._prevBtn = null;
    this._nextBtn = null;
    this._scrollHandler = null;
    this._resizeObserver = null;
    this._keydownHandler = null;
  }

  connectedCallback() {
    this._init();
  }

  disconnectedCallback() {
    this._teardown();
  }

  /* -------------------------------------------------------------------------
   * Initialise — called on first connect and on shopify:section:load
   * ---------------------------------------------------------------------- */
  _init() {
    const sectionId = this.dataset.sectionId;
    if (!sectionId) return;

    this._scrollContainer = this.querySelector('[data-scroll-container]');
    this._prevBtn = this.querySelector('.ml-arrow--prev');
    this._nextBtn = this.querySelector('.ml-arrow--next');

    if (!this._scrollContainer) return; // non-slider or no items

    // Bind handlers (store references for removal)
    this._scrollHandler = this._onScroll.bind(this);
    this._keydownHandler = this._onKeydown.bind(this);

    // Scroll listener — passive for performance
    this._scrollContainer.addEventListener('scroll', this._scrollHandler, { passive: true });

    // Keyboard navigation on the list
    this._scrollContainer.addEventListener('keydown', this._keydownHandler);

    // Arrow button click handlers
    if (this._prevBtn) {
      this._prevBtn.addEventListener('click', this._onPrev.bind(this));
    }
    if (this._nextBtn) {
      this._nextBtn.addEventListener('click', this._onNext.bind(this));
    }

    // ResizeObserver keeps disabled states correct after viewport/font changes
    this._resizeObserver = new ResizeObserver(() => {
      this._updateArrows();
    });
    this._resizeObserver.observe(this._scrollContainer);

    // Set initial arrow states
    this._updateArrows();
  }

  /* -------------------------------------------------------------------------
   * Teardown — called on shopify:section:unload
   * ---------------------------------------------------------------------- */
  _teardown() {
    if (this._scrollContainer) {
      this._scrollContainer.removeEventListener('scroll', this._scrollHandler, { passive: true });
      this._scrollContainer.removeEventListener('keydown', this._keydownHandler);
    }
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    this._scrollContainer = null;
    this._prevBtn = null;
    this._nextBtn = null;
  }

  /* -------------------------------------------------------------------------
   * Scroll the list by one "page" (the visible width of the container)
   * ---------------------------------------------------------------------- */
  _scrollByPage(direction) {
    if (!this._scrollContainer) return;
    const amount = this._scrollContainer.clientWidth * direction;
    this._scrollContainer.scrollBy({ left: amount, behavior: 'smooth' });
  }

  _onPrev() { this._scrollByPage(-1); }
  _onNext() { this._scrollByPage(1); }

  /* -------------------------------------------------------------------------
   * Update arrow aria-disabled based on scroll position
   * ---------------------------------------------------------------------- */
  _updateArrows() {
    if (!this._scrollContainer) return;

    const { scrollLeft, scrollWidth, clientWidth } = this._scrollContainer;
    const atStart = scrollLeft <= 1;
    const atEnd   = scrollLeft + clientWidth >= scrollWidth - 1;

    if (this._prevBtn) {
      this._prevBtn.setAttribute('aria-disabled', atStart ? 'true' : 'false');
    }
    if (this._nextBtn) {
      this._nextBtn.setAttribute('aria-disabled', atEnd ? 'true' : 'false');
    }
  }

  _onScroll() {
    this._updateArrows();
  }

  /* -------------------------------------------------------------------------
   * Keyboard: ArrowLeft / ArrowRight scroll when focus is inside the list
   * ---------------------------------------------------------------------- */
  _onKeydown(event) {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      this._scrollByPage(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      this._scrollByPage(1);
    }
  }
}

// Register the custom element
if (!customElements.get('multi-listing-section')) {
  customElements.define('multi-listing-section', MultiListingSection);
}

/* =============================================================================
   Shopify Theme Editor events — handle re-init and teardown
   ============================================================================= */

/**
 * shopify:section:load fires when a section is added / reloaded in the editor.
 * We locate the matching custom element and call _init() again so a fresh
 * DOM gets properly wired up.
 */
document.addEventListener('shopify:section:load', (event) => {
  const sectionEl = event.target.querySelector('multi-listing-section');
  if (sectionEl) {
    sectionEl._teardown();
    sectionEl._init();
  }
});

/**
 * shopify:section:unload fires when a section is removed in the editor.
 * Clean up listeners so there are no memory leaks.
 */
document.addEventListener('shopify:section:unload', (event) => {
  const sectionEl = event.target.querySelector('multi-listing-section');
  if (sectionEl) {
    sectionEl._teardown();
  }
});

/* =============================================================================
   Polyfill guard — ResizeObserver is widely supported (Chrome 64+, FF 69+,
   Safari 13.1+), but we guard gracefully.
   ============================================================================= */
if (typeof ResizeObserver === 'undefined') {
  // Minimal no-op shim so the class still loads in legacy environments
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
