(() => {
  'use strict';

  const style = 'https://tiles.openfreemap.org/styles/positron';
  const sdk = new URL('vendor/maplibre-gl.js?v=5.6.1', document.currentScript.src);
  let loading;

  function loadMapLibre() {
    if (window.maplibregl) return Promise.resolve(window.maplibregl);
    loading ??= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = sdk.href;
      script.onload = () => resolve(window.maplibregl);
      script.onerror = () => reject(new Error('Street map renderer unavailable'));
      document.head.append(script);
    }).catch(error => {
      loading = undefined;
      throw error;
    });
    return loading;
  }

  class StreetTiles {
    constructor(container, onChange) {
      this.onChange = onChange;
      this.pane = document.createElement('div');
      this.pane.className = 'travel-map__streets';
      this.pane.setAttribute('aria-hidden', 'true');
      this.pane.inert = true;
      container.prepend(this.pane);
    }

    prepare(view) {
      const previous = this.view;
      const changed = !previous || previous.x !== view.x || previous.y !== view.y || previous.ratio !== view.ratio;
      const resized = !previous || previous.width !== view.width || previous.height !== view.height;
      if (!changed && !resized) return;
      this.view = view;
      if (this.map) {
        this.ready = false;
        if (resized) this.map.resize();
        if (changed) this.map.jumpTo(this.options(view));
      } else if (!this.connecting) {
        this.connecting = loadMapLibre().then(api => {
          this.map = new api.Map({
            container: this.pane, style, ...this.options(this.view), interactive: false,
            attributionControl: false, renderWorldCopies: false, fadeDuration: 0,
          });
          this.map.on('idle', () => {
            const source = this.map.getSource('openmaptiles');
            if (!source || !this.map.isSourceLoaded('openmaptiles') || !this.map.areTilesLoaded()) return;
            this.ready = true;
            this.failed = false;
            clearTimeout(this.timer);
            this.timer = null;
            this.onChange();
          });
          this.map.on('error', event => {
            if (this.ready || !this.map.getStyle()?.layers?.length || event.sourceId === 'openmaptiles') {
              if (!this.ready) this.reportFailure();
            }
          });
        }).catch(() => this.reportFailure()).finally(() => { this.connecting = null; });
      }
      if (!this.timer && !this.ready) this.timer = setTimeout(() => this.reportFailure(), 8500);
    }

    options({ x, y, ratio }) {
      return { center: [x, window.TravelAtlasRelief.inverseY(y)], zoom: Math.log2(ratio * 360 / 512) };
    }

    reportFailure() {
      clearTimeout(this.timer);
      this.timer = null;
      if (this.failed) return;
      this.failed = true;
      this.onChange();
    }

    draw(view, alreadyVisible) {
      this.prepare(view);
      return { ready: this.ready || alreadyVisible && !this.failed, failed: this.failed };
    }
  }

  window.TravelAtlasStreetTiles = StreetTiles;
})();
