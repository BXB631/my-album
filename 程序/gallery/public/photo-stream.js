
(function () {
  'use strict';

  const GAP = 4;
  const NARROW_WIDTH = 720;
  const MIN_CELL_WIDE = 145;
  const MIN_CELL_NARROW = 104;
  const ROW_BUFFER = 2;
  const DAY_HEADER_HEIGHT = 53;
  const DAY_BLOCK_GAP = 10;
  const SCAN_ROWS_PER_BLOCK = 6;
  const CHUNK_MIN = 64;
  const CHUNK_MAX = 256;
  const THUMB_CONCURRENCY = 4;
  const NODE_POOL_LIMIT = 128;
  const SCAN_POLL_INTERVAL = 400;

  function computeMetrics(width, viewportWidth, target) {
    const narrow = viewportWidth < NARROW_WIDTH;
    const minCell = target || (narrow ? MIN_CELL_NARROW : MIN_CELL_WIDE);
    const columns = Math.max(1, Math.round((width + GAP) / (minCell + GAP)));
    const cell = (width - GAP * (columns - 1)) / columns;
    const rowHeight = cell + GAP;

    return { columns, cell, rowHeight };
  }

  function buildBlocks({
    days,
    total,
    columns,
    rowHeight,
    headerHeight = DAY_HEADER_HEIGHT,
    blockGap = DAY_BLOCK_GAP,
  }) {
    const blocks = [];
    const itemsPerScanBlock = Math.max(1, SCAN_ROWS_PER_BLOCK * columns);

    if (!days.length) {
      for (let start = 0; start < total; start += itemsPerScanBlock) {
        const itemCount = Math.min(itemsPerScanBlock, total - start);
        const rows = Math.ceil(itemCount / columns);

        blocks.push({
          kind: 'scan',
          itemStart: start,
          itemCount,
          rows,
          height: rows * rowHeight,
        });
      }

      return blocks;
    }

    for (const day of days) {
      const rows = Math.ceil(day.count / columns);

      blocks.push({
        kind: 'day',
        key: day.key,
        city: day.city,
        count: day.count,
        itemStart: day.itemStart,
        itemCount: day.count,
        rows,
        height: headerHeight + rows * rowHeight - GAP + blockGap,
      });
    }

    return blocks;
  }

  function blockTops(blocks) {
    const tops = new Array(blocks.length + 1);
    tops[0] = 0;

    for (let index = 0; index < blocks.length; index += 1) {
      tops[index + 1] = tops[index] + blocks[index].height;
    }

    return tops;
  }

  function findWindow(tops, blocks, from, to) {
    if (!blocks.length) {
      return { start: 0, end: 0 };
    }

    let low = 0;
    let high = blocks.length;

    while (low < high) {
      const mid = (low + high) >> 1;

      if (tops[mid + 1] > from) {
        high = mid;
      } else {
        low = mid + 1;
      }
    }

    const start = Math.min(low, blocks.length - 1);
    let end = start;

    while (end < blocks.length && tops[end] < to) {
      end += 1;
    }

    return { start, end: Math.max(end, start + 1) };
  }

  function chunkRange(start, end, chunkSize) {
    const first = Math.floor(start / chunkSize);
    const last = Math.floor((Math.max(end, start + 1) - 1) / chunkSize);

    return { first, last };
  }

  const geometry = {
    justify,
    rowSlice,
    scrollPlan,
    computeMetrics,
    buildBlocks,
    blockTops,
    findWindow,
    chunkRange,
    constants: {
      GAP,
      NARROW_WIDTH,
      MIN_CELL_WIDE,
      MIN_CELL_NARROW,
      ROW_BUFFER,
      DAY_HEADER_HEIGHT,
      DAY_BLOCK_GAP,
      SCAN_ROWS_PER_BLOCK,
    },
  };

  function justify(block, ratios, width, target) {
    const cells = [];
    let y = 0;
    while (cells.length < block.itemCount) {
      const first = cells.length;
      let sum = 0;
      let end = first;
      while (end < block.itemCount) {
        const ratio = ratios[block.itemStart + end] || 1;
        const remaining = width - GAP * (end - first);
        if (sum && Math.abs(remaining / (sum + ratio) - target) >
            Math.abs((remaining + GAP) / sum - target)) break;
        sum += ratio;
        end++;
        if (remaining / sum <= target) break;
      }
      let h = (width - GAP * (end - first - 1)) / sum;
      if (end === block.itemCount && h > target * 1.18) h = target;
      let x = 0;
      for (let index = first; index < end; index++) {
        const w = h * (ratios[block.itemStart + index] || 1);
        cells.push({x, y, w, h});
        x += w + GAP;
      }
      y += h + GAP;
    }
    block.cells = cells;
    block.gridHeight = y - GAP;
  }

  // Keep the day at its full height for sticky dates, but mount whole rows only.
  function rowSlice(block, metrics, from, to) {
    const {itemCount, cells} = block;
    if (!cells) {
      const clamp = row => Math.min(itemCount, Math.max(0, row * metrics.columns));
      // Compare edges in pixels before rounding fractional CSS row sizes.
      const a = Math.floor(from / metrics.rowHeight);
      const b = Math.floor(to / metrics.rowHeight);
      const first = clamp(a * metrics.rowHeight + metrics.cell <= from ? a+1 : a);
      const end = clamp(b * metrics.rowHeight < to ? b+1 : b);
      return {first, end: Math.max(first, end)};
    }
    function lowerBound(edge, bottom) {
      let lo = 0, hi = itemCount;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const cell = cells[mid];
        if (bottom ? cell.y + cell.h <= edge : cell.y < edge) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }
    return {first: lowerBound(from,true), end: lowerBound(to,false)};
  }

  // Velocity is in CSS pixels per millisecond. Predict at most four rows ahead.
  function scrollPlan(velocity, rowHeight) {
    const speed = Math.abs(velocity) * 1000 / rowHeight;
    const travel = Math.min(4, speed * 0.12);
    const moving = speed > 0.3;
    const fast = speed >= 13;
    const ahead = moving ? Math.min(5, 2 + Math.ceil(travel)) : ROW_BUFFER;
    const behind = moving ? 1 : ROW_BUFFER;
    return {
      fast, moving, direction: Math.sign(velocity),
      preheat: moving ? Math.min(3, 1 + Math.floor(travel)) : 1,
      before: velocity < 0 ? ahead : behind,
      after: velocity < 0 ? behind : ahead,
      lead: travel * Math.sign(velocity) * rowHeight
    };
  }

  function positionCards(grid, block, first, metrics) {
    const cells = block.cells;
    grid.classList.toggle('justified', !!cells);
    grid.style.height = (cells ? block.gridHeight : block.rows * metrics.rowHeight - GAP) + 'px';
    grid.style.paddingTop = !cells && first < block.itemCount
      ? Math.floor(first / metrics.columns) * metrics.rowHeight + 'px' : '';
    grid.style.alignContent = 'start';
    grid.style.gridAutoRows = cells ? '' : metrics.cell + 'px';
    if (!cells && !grid.__cells) return;
    grid.__cells = cells;
    for (let i = 0; i < grid.children.length; i++) {
      const card = grid.children[i];
      const cell = cells?.[first + i];
      if (card.__cell === cell) continue;
      card.__cell = cell;
      card.style.cssText = cell
        ? 'left:' + cell.x + 'px;top:' + cell.y + 'px;width:' + cell.w + 'px;height:' + cell.h + 'px'
        : '';
    }
  }

  function createPhotoStream(config) {
    const gallery = config.gallery;
    const renderCard = config.renderCard;
    const itemKey = config.itemKey || ((item) => (item ? item.id : ''));
    const renderDayHeader = config.renderDayHeader;
    const fetchJson = config.fetchJson;
    const onStateChange = config.onStateChange || function () {};
    const onBeforeFirstLoad = config.onBeforeFirstLoad || function () {};
    const renderEmptyState =
      config.renderEmptyState ||
      function () {
        return document.createTextNode('');
      };
    const renderErrorState =
      config.renderErrorState ||
      function () {
        return document.createTextNode('');
      };

    const topSpacer = document.createElement('div');
    topSpacer.className = 'stream-spacer';
    const middle = document.createElement('div');
    middle.className = 'stream-window';

    const renderedBlocks = new Map();
    const nodePool = new Map();
    const bottomSpacer = document.createElement('div');
    bottomSpacer.className = 'stream-spacer';

    let aspectTimer;
    let contentVersion = 0;
    let pollTimer = null;
    let renderFrame = null;
    let generation = 0;
    let destroyed = false;

    const state = {
      mode: 'square', target: 165, ratios: [],
      filter: 'all',
      revision: -1,
      phase: 'idle',
      grouped: false,
      total: 0,
      filled: 0,
      imageCount: 0,
      videoCount: 0,
      scanning: false,
      items: [],
      days: [],
      folders: null,
      foldersToken: null,
      uncategorizedCount: 0,
      libraryTotal: 0,
      layoutKey: '',
      uiKey: '',
      blocks: [],
      tops: [0],
      chunks: new Map(),
      loaded: new Map(),
      chunkSize: CHUNK_MIN,
      metrics: { columns: 1, cell: 0, rowHeight: 0 },
      measuredWidth: -1,
      headerHeight: DAY_HEADER_HEIGHT,
      blockGap: DAY_BLOCK_GAP,
      window: { start: 0, end: 0 },
      renderedKey: '',
      fromIndex: false,
      error: null,
      source: null,
    };

    const thumbQueue = new Map();
    // Keep only versioned URLs, never decoded images or a second disk copy.
    const recentThumbs = new Set();
    let thumbActive = 0;
    let thumbPass = 0;
    let idleTimer = null;
    let lastScrollY = window.scrollY;
    let lastScrollAt = 0;
    let velocity = 0;
    let movingTimer = null;
    let settling = false;

    let toolbar = 0, footer = 0;
    let galleryDocumentTop = 0;
    let galleryTopMeasuredAt = 0;

    function invalidateGalleryTop() {
      galleryTopMeasuredAt = 0;
    }

    function getGalleryDocumentTop() {
      const now = Date.now();

      if (now - galleryTopMeasuredAt > 1000) {
        galleryDocumentTop =
          gallery.getBoundingClientRect().top + window.scrollY;
        toolbar = document.querySelector('.tools')?.offsetHeight || 0;
        footer = document.querySelector('.status')?.offsetHeight || 0;
        galleryTopMeasuredAt = now;
      }

      return galleryDocumentTop;
    }

    function query(path, extra) {
      const params = new URLSearchParams();

      params.set('folder', state.filter);

      if (extra) {
        for (const [key, value] of Object.entries(extra)) {
          if (value !== undefined && value !== null && value !== '') {
            params.set(key, String(value));
          }
        }
      }

      return fetchJson(`${path}?${params.toString()}`);
    }

    function mergeItems(offset, items) {
      contentVersion++;
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index];

        if (item) {
          state.items[offset + index] = item;
          state.loaded.set(item.id, item);
        }
      }
    }

    // Retain the visible pages and a small return window. Drop metadata, never image files.
    function trimChunks(first,last) {
      for (const key of state.chunks.keys()) {
        if (key >= first-4 && key <= last+4) continue;
        state.chunks.delete(key);
        const offset = key * state.chunkSize;
        for (let i=offset; i<offset+state.chunkSize; i++) {
          const item = state.items[i];
          if (item) state.loaded.delete(item.id);
          delete state.items[i];
        }
      }
    }

    async function loadChunk(chunkIndex) {
      const epoch = generation;
      const key = chunkIndex;

      if (state.chunks.get(key)) {
        return;
      }

      const pending = {};
      state.chunks.set(key, pending);

      const offset = chunkIndex * state.chunkSize;

      if (offset >= state.total) {
        state.chunks.set(key, 'ready');
        return;
      }

      const limit = Math.min(state.chunkSize, state.total - offset);
      const revision = state.revision;

      try {
        const data = await query('/api/library/items', {
          offset,
          limit,
        });

        if (state.chunks.get(key) !== pending || destroyed || epoch !== generation || revision !== state.revision) return;
        if (Number(data?.revision) !== revision || data.filter !== state.filter) {
          state.chunks.delete(key);
          if (!state.scanning && data?.revision > revision) await start();
          return;
        }

        mergeItems(offset, data?.items || []);
        const partial = state.scanning && (limit < state.chunkSize || data.items.some(item => !item));
        state.chunks.set(key, partial ? 'partial' : 'ready');
        scheduleRender();
      } catch {
        if (state.chunks.get(key) === pending) state.chunks.delete(key);
      }
    }

    function ensureChunks(start, end) {
      const { first, last } = chunkRange(start, end, state.chunkSize);

      trimChunks(first,last);
      for (let index = first; index <= last; index += 1) {
        if (index * state.chunkSize < state.total) {
          loadChunk(index);
        }
      }
    }

    function resetData() {
      clearTimeout(aspectTimer);
      resetMotion();
      state.loaded.clear();
      state.available = 0;
      state.source = null;
      state.items = [];
      state.days = [];
      state.ratios = [];
      state.ratiosReady = false;
      state.folders = null;
      state.foldersToken = null;
      state.uncategorizedCount = 0;
      state.libraryTotal = 0;
      state.layoutKey = '';
      state.uiKey = '';
      state.blocks = [];
      state.calibrated = null;
      state.tops = [0];
      state.chunks = new Map();
      state.renderedKey = '';
      clearRenderedBlocks();
      cancelThumbWork();
    }

    function clearNodePool() {
      for (const node of nodePool.values()) {
        node.__teardown?.();
        node.remove();
      }

      nodePool.clear();
    }

    function cancelThumbWork() {
      clearTimeout(idleTimer);
      idleTimer = null;
      for (const [id, task] of thumbQueue) {
        if (!task.running) thumbQueue.delete(id);
        else if (destroyed || !task.image.isConnected) task.finish();
      }
    }

    function enqueueThumb(index, card, priority) {
      const item = state.items[index];

      if (!item) {
        return;
      }

      const image = card.querySelector('img');

      if (!image) {
        return;
      }

      if (image.complete && image.naturalWidth && image.getAttribute('src') === item.thumbUrl) {
        const video = item.type === 'video';
        const loaded = video ? 'has-poster' : 'is-loaded';
        if (!card.classList.contains(loaded)) {
          card.classList.remove(video ? 'poster-error' : 'has-error');
          card.classList.add(loaded);
        }
        return;
      }
      if (image.retryAfter > Date.now()) return;
      if (settling && priority >= 1000) return;

      const existing = thumbQueue.get(item.id);

      if (existing && existing.image !== image) {
        existing.finish?.();
      } else if (existing) {
        existing.pass = thumbPass;
        existing.priority = priority;
        if (existing.running && priority < 500) image.fetchPriority = 'high';
        return;
      }

      thumbQueue.set(item.id, {
        id: item.id,
        image,
        url: item.thumbUrl,
        pass: thumbPass,
        priority,
        running: false,
      });
    }

    function pumpThumbs(idle = false) {
      if (destroyed || (idle && settling)) return;
      const queue = [...thumbQueue.values()]
        .filter(task => !task.running && task.image.isConnected)
        .sort((a, b) => a.priority - b.priority);
      if (!idle && queue[0]?.priority >= 1000) {
        if (!thumbActive && !idleTimer) {
          idleTimer = setTimeout(() => {
            idleTimer = null;
            pumpThumbs(true);
          }, 120);
        }
        return;
      }
      // Let visible repeat requests bypass busy cold slots. Server limits
      // still apply when a cache entry was evicted or cleared meanwhile.
      const limit = idle ? 2 : THUMB_CONCURRENCY;
      for (const task of queue) {
        if (!idle && task.priority >= 1000) break;
        if (thumbActive >= limit) {
          if (idle || task.priority >= 500 || thumbActive >= 2 * limit) break;
          if (!recentThumbs.has(task.url)) continue;
        }
        const { image } = task;
        task.running = true;
        thumbActive++;
        task.finish = event => {
          image.removeEventListener('load', task.finish);
          image.removeEventListener('error', task.finish);
          if (event?.type === 'load') {
            recentThumbs.delete(task.url);
            if (recentThumbs.size >= 1024) recentThumbs.delete(recentThumbs.values().next().value);
            recentThumbs.add(task.url);
            image.failures = 0;
            image.retryAfter = 0;
          } else if (event?.type === 'error') {
            recentThumbs.delete(task.url);
            image.failures = (image.failures || 0) + 1;
            const delay = image.failures === 1 ? 300 : 1200;
            image.retryAfter = Date.now() + delay;
            if (image.failures <= 2) {
              setTimeout(() => {
                if (!destroyed && image.isConnected && image.retryAfter) scheduleRender();
              }, delay + 10);
            } else image.retryAfter = Infinity;
          }
          if (!event && !(image.complete && image.naturalWidth)) image.removeAttribute('src');
          thumbQueue.delete(task.id);
          thumbActive--;
          if (event) pumpThumbs();
        };
        image.addEventListener('load', task.finish);
        image.addEventListener('error', task.finish);
        image.fetchPriority = task.priority < 500 ? 'high' : 'low';
        image.src = task.url;
      }
    }

    function scheduleThumbs() {
      thumbPass++;
      cancelThumbWork();

      const {top, bottom, slices, plan} = state.window;
      const {rowHeight} = state.metrics;
      settling = plan.fast;
      const center = (top + bottom) / 2;
      // Aim at the incoming edge when a row crosses the viewport faster than a decode.
      const incoming = plan.fast ? Math.min(rowHeight * 2, Math.abs(velocity) * 65) : 0;
      const focus = Math.max(top-incoming/2, Math.min(bottom+incoming/2, center+plan.lead));
      for (const {block, base, start} of slices) {
        const grid = renderedBlocks.get(block.itemStart).grid;
        for (let j = 0; j < grid.children.length; j++) {
          const card = grid.children[j];
          if (!card.dataset.streamIndex) continue;
          const offset = start + j - block.itemStart;
          const y = base + rowY(block, offset);
          const height = block.cells?.[offset]?.h ?? state.metrics.cell;
          const side = y >= bottom ? 1 : y+height <= top ? -1 : 0;
          const forward = side === plan.direction;
          const gap = side > 0 ? y-bottom : top-y-height;
          if (side) {
            const rows = forward ? plan.preheat : 1;
            if (gap >= rows * rowHeight && !recentThumbs.has(state.items[start+j]?.thumbUrl)) continue;
          }
          const distance = Math.abs(y + height/2 - focus) / rowHeight;
          let rank = 0;
          if (side && !forward) rank = plan.moving ? 2000 : 1000;
          if (side && forward) rank = gap < incoming ? 0.25 : 500;
          enqueueThumb(start + j, card, rank + distance);
        }
      }
      for (const task of thumbQueue.values()) {
        if (task.running && task.pass !== thumbPass) task.finish();
      }
      pumpThumbs();
    }

    function measure() {
      const width = gallery.clientWidth || window.innerWidth;

      if (Math.abs(width - state.measuredWidth) < 1) {
        return false;
      }

      state.measuredWidth = width;
      state.metrics = computeMetrics(width, window.innerWidth, state.target);

      const visibleItems = Math.ceil(
        (window.innerHeight / Math.max(1, state.metrics.rowHeight)) *
          state.metrics.columns
      );

      if (!state.chunks.size) state.chunkSize = Math.max(
        CHUNK_MIN,
        Math.min(CHUNK_MAX, visibleItems)
      );

      return true;
    }

    function rebuildLayout() {
      state.blocks = buildBlocks({
        days: state.days,
        total: state.total,
        columns: state.metrics.columns,
        rowHeight: state.metrics.rowHeight,
        headerHeight: state.headerHeight,
        blockGap: state.blockGap,
      });
      if (state.mode === 'justified' && state.days.length) {
        for (const block of state.blocks) {
          justify(block, state.ratios, state.measuredWidth, state.target);
          block.height = block.gridHeight + state.headerHeight + state.blockGap;
        }
      }
      state.tops = blockTops(state.blocks);
    }

    function calibrate() {
      let changed = false;
      const card = middle.querySelector('.media-card');

      if (card && state.mode === 'square') {
        const height = card.getBoundingClientRect().height;

        if (height > 1) {
          const measured = height + GAP;

          if (Math.abs(measured - state.metrics.rowHeight) > 0.5) {
            state.metrics = {
              ...state.metrics,
              cell: height,
              rowHeight: measured,
            };
            changed = true;
          }
        }
      }

      const header = middle.querySelector('.day-header');

      if (header) {
        const rect = header.getBoundingClientRect();
        const style = window.getComputedStyle(header);
        const measured =
          rect.height + (Number.parseFloat(style.marginBottom) || 0);

        if (measured > 1 && Math.abs(measured - state.headerHeight) > 0.5) {
          state.headerHeight = measured;
          changed = true;
        }
      }

      return changed;
    }

    function createPlaceholder() {
      const placeholder = document.createElement('div');
      placeholder.className = 'media-card stream-placeholder';
      placeholder.innerHTML = '<span class="thumb-shimmer"></span>';
      return placeholder;
    }

    function nodeForIndex(index) {
      const item = state.items[index];
      const pooled = nodePool.get(index);

      if (pooled) {
        nodePool.delete(index);

        pooled.__teardown?.();

        const pooledIsPlaceholder = pooled.classList.contains(
          'stream-placeholder'
        );
        const staleCard =
          !pooledIsPlaceholder && item && pooled.__itemKey !== itemKey(item);

        if (!staleCard && Boolean(item) !== pooledIsPlaceholder) {
          if (item) pooled.paintFavorite?.(item.favorite);
          return pooled;
        }

        pooled.remove();
      }

      if (!item) {
        return createPlaceholder();
      }

      const card = renderCard(item, { deferThumbnail: true });
      const image = card.querySelector('img');
      image?.addEventListener('load', () => {
        if (state.items[index]?.id !== item.id || !image.naturalHeight || !state.grouped) return;
        const ratio = image.naturalWidth / image.naturalHeight;
        if (Math.abs(ratio - state.ratios[index]) < 0.01) return;
        state.ratios[index] = ratio;
        if (state.mode === 'justified') {
          clearTimeout(aspectTimer);
          aspectTimer = setTimeout(reflow, 100);
        }
      });
      card.dataset.streamIndex = String(index);
      return card;
    }

    function stashNode(node, index) {
      if (!node || nodePool.get(index) === node) {
        return;
      }

      node.__teardown?.();
      const image = node.querySelector('img');
      if (image?.failures) {
        image.failures = 0;
        image.retryAfter = 0;
      }
      if (node.__cell) {
        node.style.cssText = '';
        node.__cell = null;
      }
      nodePool.set(index, node);

      while (nodePool.size > NODE_POOL_LIMIT) {
        const oldest = nodePool.keys().next().value;
        const dropped = nodePool.get(oldest);
        nodePool.delete(oldest);
        dropped.remove();
      }
    }

    function currentWindow() {
      const {rowHeight} = state.metrics;
      const relative = window.scrollY - getGalleryDocumentTop();
      const top = relative + toolbar;
      const bottom = relative + window.innerHeight - footer;
      const plan = scrollPlan(velocity, rowHeight);
      const from = top - plan.before * rowHeight;
      const to = bottom + plan.after * rowHeight;
      const range = findWindow(state.tops, state.blocks, from, to);
      const slices = [];
      for (let i = range.start; i < range.end; i++) {
        const block = state.blocks[i];
        const base = state.tops[i] + (block.kind === 'day' ? state.headerHeight : 0);
        const {first, end} = rowSlice(block,state.metrics,from-base,to-base);
        slices.push({block, base, start:block.itemStart+first, end:block.itemStart+end});
      }
      return {...range, top, bottom, plan, slices};
    }

    function clearRenderedBlocks() {
      for (const card of middle.querySelectorAll(".is-live")) card.__teardown?.();
      renderedBlocks.clear();
      clearNodePool();
      middle.replaceChildren();
    }

    function insertBlockInOrder(el, block) {
      let candidate = null;

      for (const entry of renderedBlocks.values()) {
        if (
          entry.itemStart > block.itemStart &&
          (!candidate || entry.itemStart < candidate.itemStart)
        ) {
          candidate = entry;
        }
      }

      if (candidate) {
        middle.insertBefore(el, candidate.el);
        return;
      }

      middle.append(el);
    }

    function newBlock(block) {
      const el = document.createElement('section');
      const grid = document.createElement('div');
      grid.className = 'media-grid stream-grid';
      el.append(grid);
      insertBlockInOrder(el, block);
      const entry = {el, grid, itemStart:block.itemStart, start:0, end:0};
      renderedBlocks.set(block.itemStart, entry);
      return entry;
    }

    function trimRows(entry, start, end) {
      const grid = entry.grid;
      while (entry.start < entry.end && entry.start < start) {
        const node = grid.firstElementChild;
        stashNode(node, entry.start++);
        node.remove();
      }
      while (entry.end > entry.start && entry.end > end) {
        const node = grid.lastElementChild;
        stashNode(node, --entry.end);
        node.remove();
      }
      if (entry.start === entry.end) entry.start = entry.end = start;
    }

    function patchRows(entry, {block,start,end}) {
      const {grid,el} = entry;
      const changed = entry.block !== block;
      const refresh = entry.version !== contentVersion;
      if (!changed && !refresh && entry.start === start && entry.end === end) return;
      if (changed) {
        const prev = entry.block;
        if (!prev || prev.kind !== block.kind || prev.key !== block.key ||
            prev.count !== block.count || prev.city !== block.city) {
          el.className = 'stream-block is-' + block.kind;
          el.querySelector('.day-header')?.remove();
          if (block.kind === 'day') el.prepend(renderDayHeader(block));
        }
        grid.style.gap = GAP + 'px';
        grid.style.gridTemplateColumns = 'repeat(' + state.metrics.columns + ', minmax(0, 1fr))';
      }

      // Overlapping rows stay attached, including focused and playing cards.
      trimRows(entry, start, end);
      if (refresh) {
        for (let i = entry.start; i < entry.end; i++) {
          const node = grid.children[i-entry.start];
          const item = state.items[i];
          const stale = item ? node.__itemKey !== itemKey(item) || node.dataset.streamIndex !== String(i)
            : !node.classList.contains('stream-placeholder');
          if (!stale) continue;
          node.__teardown?.();
          node.replaceWith(nodeForIndex(i));
        }
      }
      if (start < entry.start) {
        const prefix = document.createDocumentFragment();
        for (let i=start; i<entry.start; i++) prefix.append(nodeForIndex(i));
        grid.prepend(prefix);
      }
      if (end > entry.end) {
        const suffix = document.createDocumentFragment();
        for (let i=entry.end; i<end; i++) suffix.append(nodeForIndex(i));
        grid.append(suffix);
      }
      entry.start = start;
      entry.end = end;
      entry.block = block;
      entry.version = contentVersion;
      positionCards(grid,block,start-block.itemStart,state.metrics);
    }

    function syncRenderedBlocks({slices}) {
      const wanted = new Set(slices.map(s => s.block.itemStart));
      for (const [key, entry] of renderedBlocks) {
        if (wanted.has(key)) continue;
        trimRows(entry,0,0);
        entry.el.remove();
        renderedBlocks.delete(key);
      }
      for (const slice of slices) {
        const entry = renderedBlocks.get(slice.block.itemStart) || newBlock(slice.block);
        patchRows(entry, slice);
      }
    }

    function renderNow() {
      if (destroyed) {
        return;
      }

      const stateKey = [
        state.revision,
        state.filter,
        state.metrics.columns,
        state.error || '',
        state.phase,
      ].join(':');

      if (state.error) {
        if (state.renderedKey !== `error:${stateKey}`) {
          state.renderedKey = `error:${stateKey}`;
          topSpacer.style.height = '0px';
          bottomSpacer.style.height = '0px';
          clearRenderedBlocks();
          middle.append(renderErrorState(state.error));
        }
        return;
      }

      if (state.phase === 'ready' && !state.total) {
        if (state.renderedKey !== `empty:${stateKey}`) {
          state.renderedKey = `empty:${stateKey}`;
          topSpacer.style.height = '0px';
          bottomSpacer.style.height = '0px';
          clearRenderedBlocks();
          middle.append(renderEmptyState());
        }
        return;
      }

      if (!state.total || !state.blocks.length) {
        topSpacer.style.height = '0px';
        bottomSpacer.style.height = '0px';
        clearRenderedBlocks();
        state.window = { start: 0, end: 0 };
        state.renderedKey = '';
        return;
      }

      const windowRange = currentWindow();
      const {slices} = windowRange;
      if (slices.length) ensureChunks(slices[0].start, slices.at(-1).end);

      state.window = windowRange;
      if (state.grouped) config.onVisibleDates?.(visibleDates());

      topSpacer.style.height = `${state.tops[windowRange.start]}px`;
      bottomSpacer.style.height = `${
        state.tops[state.blocks.length] - state.tops[windowRange.end]
      }px`;

      const needsCalibration = state.calibrated !== state.blocks;
      state.calibrated = state.blocks;
      syncRenderedBlocks(windowRange);
      scheduleThumbs();

      if (needsCalibration && calibrate()) {
        rebuildLayout();
        scheduleRender();
      }
    }

    function scheduleRender() {
      if (renderFrame || destroyed) {
        return;
      }

      renderFrame = window.requestAnimationFrame(() => {
        renderFrame = null;
        renderNow();
      });
    }

    function publish() {
      onStateChange({
        phase: state.phase,
        scanning: state.scanning,
        grouped: state.grouped,
        total: state.total,
        filled: state.filled,
        discovered: state.discovered,
        imageCount: state.imageCount,
        videoCount: state.videoCount,
        filter: state.filter,
        days: state.days.length,
        partialDays: false,
        revision: state.revision,
        fromIndex: state.fromIndex,
        error: state.error,
        source: state.source,
        folders: state.folders,
        foldersToken: state.foldersToken,
        uncategorizedCount: state.uncategorizedCount,
        libraryTotal: state.libraryTotal,
      });
    }

    function visibleDates() {
      if (!state.grouped || !state.days.length) return null;
      const {top, bottom, slices} = state.window;
      let first, last;
      // Ignore preloaded rows, the sticky date header and the fixed status bar.
      for (const {block, base} of slices || []) {
        const range = rowSlice(block, state.metrics, top + state.headerHeight - base, bottom - base);
        if (range.end <= range.first) continue;
        first ??= block.key;
        last = block.key;
      }
      return first ? {first, last} : null;
    }

    function scrollToPeriod(period) {
      if (!state.grouped) return false;
      // The day list already follows the active sort and search. Off-screen
      // headers are virtual, so scroll by layout offsets rather than DOM nodes.
      const index = state.days.findIndex(day => day.key.startsWith(period + '-'));
      if (index < 0 || !state.blocks[index]) return false;
      resetMotion();
      invalidateGalleryTop();
      const top = getGalleryDocumentTop() + state.tops[index] - toolbar;
      window.scrollTo({top: Math.max(0, top), behavior: 'instant'});
      scheduleRender();
      return true;
    }

    function anchorIdAtTop() {
      const {top, bottom, slices} = state.window;
      for (const {block,base} of slices || []) {
        const {first,end} = rowSlice(block,state.metrics,top-base,bottom-base);
        for (let i=first; i<end; i++) {
          const item = state.items[block.itemStart+i];
          if (item) return item.id;
        }
      }
      return null;
    }

    async function reanchor(anchorId) {
      const epoch = generation;
      if (!anchorId) {
        return;
      }

      try {
        const data = await query(
          `/api/library/neighbors/${encodeURIComponent(anchorId)}`
        );

        if (epoch !== generation || !data || typeof data.index !== 'number') {
          return;
        }

        const blockIndex = state.blocks.findIndex(
          (block) =>
            block.itemStart <= data.index &&
            data.index < block.itemStart + block.itemCount
        );

        if (blockIndex < 0) {
          return;
        }

        const block = state.blocks[blockIndex];
        const offsetInBlock = (block.kind === 'day' ? state.headerHeight : 0) +
          rowY(block, data.index - block.itemStart) - document.querySelector('.tools').offsetHeight;

        window.scrollTo({
          top: Math.max(
            0,
            getGalleryDocumentTop() + state.tops[blockIndex] + offsetInBlock
          ),
        });
        scheduleRender();
      } catch {
      }
    }

    async function syncDays(data, epoch) {
      if (!data.grouped || state.days.length) {
        return false;
      }

      const daysData = await query('/api/library/days', {ratios:state.mode === 'justified' ? 1 : 0});
      if (epoch !== generation || daysData?.revision !== state.revision) return false;
      state.ratios = daysData?.ratios || [];
      state.ratiosReady = !!daysData?.ratios;
      state.days = daysData?.days || [];
      if (state.mode === 'justified' && !state.ratiosReady) loadRatios();
      return true;
    }

    async function loadSummary() {
      const localGeneration = generation;
      const data = await query('/api/library/summary', {
        foldersToken: state.foldersToken,
      });

      if (destroyed || localGeneration !== generation || !data) {
        return null;
      }

      const previousRevision = state.revision;
      const nextRevision = Number(data.revision) || 0;
      const revisionChanged = nextRevision !== previousRevision;
      const wasGrouped = state.grouped;
      const anchor = !wasGrouped && data.grouped && window.scrollY > 0 ? anchorIdAtTop() : null;

      const more = state.available !== data.available || state.total !== data.total;
      state.available = data.available;
      if (more) {
        for (const [key, status] of state.chunks) {
          if (status === 'partial') state.chunks.delete(key);
        }
      }
      state.phase = data.phase;
      state.scanning = Boolean(data.scanning);
      state.grouped = Boolean(data.grouped);
      state.revision = nextRevision;
      state.total = Number(data.total) || 0;
      state.filled = Number(data.filled) || 0;
      state.discovered = Number(data.discovered ?? data.total) || 0;
      state.imageCount = Number(data.imageCount) || 0;
      state.videoCount = Number(data.videoCount) || 0;
      state.fromIndex = Boolean(data.fromIndex);
      state.error = data.error || null;
      state.source = data.source || state.source;

      if (Array.isArray(data.folders)) {
        state.folders = data.folders;
      }

      if (typeof data.foldersToken === 'string') {
        state.foldersToken = data.foldersToken;
      }

      if (data.uncategorizedCount !== undefined) {
        state.uncategorizedCount = Number(data.uncategorizedCount) || 0;
      }

      state.libraryTotal = Number(data.libraryTotal) || 0;

      if (revisionChanged) {
        contentVersion++;
        state.loaded.clear();
        state.items = [];
        state.chunks = new Map();
        state.days = [];
        state.renderedKey = '';
        clearNodePool();
      }

      if (state.items.length > state.total) {
        state.items.length = state.total;
      }

      await syncDays(data, localGeneration);

      if (destroyed || localGeneration !== generation) {
        return null;
      }

      measure();

      const uiKey = [
        state.revision,
        state.total,
        state.filled,
        state.discovered,
        state.available,
        state.days.length,
        state.foldersToken || '',
        state.phase,
        state.error || '',
        state.grouped,
      ].join(':');
      const layoutKey = [
        state.revision,
        state.total,
        state.days.length,
        state.phase,
        state.error || '',
        state.grouped,
        state.metrics.columns,
        state.metrics.rowHeight,
      ].join(':');

      if (layoutKey !== state.layoutKey) {
        state.layoutKey = layoutKey;
        rebuildLayout();
        invalidateGalleryTop();
        renderNow();
      }

      if (more && state.scanning) scheduleRender();

      if (uiKey !== state.uiKey) {
        state.uiKey = uiKey;
        publish();
      }

      if (anchor) {
        await reanchor(anchor);
      }

      return data;
    }

    function stopPolling() {
      if (pollTimer) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
    }

    function poll() {
      const epoch = generation;
      stopPolling();

      if (destroyed) {
        return;
      }

      pollTimer = window.setTimeout(async () => {
        try {
          const data = await loadSummary();

          if (data && data.scanning) {
            poll();
          }
        } catch {
          if (epoch === generation) poll();
        }
      }, state.available ? SCAN_POLL_INTERVAL : 60);
    }

    function resetMotion() {
      clearTimeout(movingTimer);
      lastScrollAt = velocity = 0;
      lastScrollY = window.scrollY;
      settling = false;
    }

    function onScroll() {
      const now = performance.now();
      const dy = window.scrollY - lastScrollY;
      const elapsed = now - lastScrollAt;
      if (dy && Math.abs(dy) < window.innerHeight * 0.85) {
        const sameRun = elapsed < 125 && lastScrollAt && velocity * dy > 0;
        const instant = dy / (elapsed > 0 && elapsed < 125 && lastScrollAt ? Math.max(8,elapsed) : 40);
        velocity = sameRun ? velocity * 0.45 + instant * 0.55 : instant;
      } else velocity = 0;
      lastScrollAt = now;
      lastScrollY = window.scrollY;
      clearTimeout(movingTimer);
      movingTimer = setTimeout(() => {
        resetMotion();
        scheduleRender();
      }, 115);
      scheduleRender();
    }

    function rowY(block, offset) {
      return block.cells?.[offset]?.y ?? Math.floor(offset / state.metrics.columns) * state.metrics.rowHeight;
    }

    function reflow() {
      resetMotion();
      const bar = document.querySelector('.tools').offsetHeight;
      const previous = window.scrollY;
      const origin = getGalleryDocumentTop() - bar;
      const relative = previous - origin;
      const b = findWindow(state.tops, state.blocks, relative, relative + 1).start;
      const old = state.blocks[b];
      let index = 0;
      let shift = 0;
      if (old && previous) {
        const base = state.tops[b] + (old.kind === 'day' ? state.headerHeight : 0);
        const {first} = rowSlice(old, state.metrics, relative-base, relative-base+1);
        let offset = Math.min(old.itemCount-1,first);
        if (offset === old.itemCount-1) {
          while (offset && rowY(old,offset-1) === rowY(old,offset)) offset--;
        }
        index = old.itemStart + offset;
        shift = relative - base - rowY(old,offset);
      }
      state.measuredWidth = -1;
      measure();
      rebuildLayout();
      if (old && previous) {
        const n = state.blocks.findIndex(block => index >= block.itemStart && index < block.itemStart + block.itemCount);
        if (n >= 0) {
          const block = state.blocks[n];
          const top = origin + state.tops[n] + (block.kind === 'day' ? state.headerHeight : 0);
          const next = top + rowY(block, index - block.itemStart) + shift;
          gallery.style.minHeight = state.tops.at(-1) + 'px';
          window.scrollTo(0, next);
          lastScrollY = window.scrollY;
        }
      }
      renderNow();
      gallery.style.minHeight = '';
    }

    function onResize() {
      invalidateGalleryTop();
      if (Math.abs(gallery.clientWidth - state.measuredWidth) >= 1) reflow();
      else scheduleRender();
    }

    let ratioRequest;
    async function loadRatios() {
      if (state.ratiosReady || !state.days.length || ratioRequest === state.days) return;
      const days = ratioRequest = state.days;
      try {
        const data = await query('/api/library/days',{ratios:1});
        if (state.days !== days || data?.revision !== state.revision || !data.ratios) return;
        for (const key of Object.keys(state.ratios)) data.ratios[key] = state.ratios[key];
        state.ratios = data.ratios;
        state.ratiosReady = true;
      } catch { /* Visible thumbnails can still supply their own ratios. */ }
      finally {
        if (ratioRequest === days) ratioRequest = null;
        if (state.days === days && state.mode === 'justified' && !destroyed) reflow();
      }
    }

    function setLayout(mode, target) {
      state.mode = mode;
      state.target = target;
      if (mode === 'justified' && !state.ratiosReady && state.days.length) return loadRatios();
      reflow();
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);

    const galleryWidthObserver =
      typeof window.ResizeObserver === 'function'
        ? new window.ResizeObserver((entries) => {
            const rect = entries[entries.length - 1]?.contentRect;
            const width = rect ? rect.width : gallery.clientWidth;

            if (!(width > 0) || Math.abs(width - state.measuredWidth) < 1) {
              return;
            }

            onResize();
          })
        : null;

    galleryWidthObserver?.observe(gallery);

    gallery.replaceChildren(topSpacer, middle, bottomSpacer);
    gallery.dataset.state = 'loading';

    async function start({ force = false, filter = state.filter } = {}) {
      const epoch = ++generation;
      state.filter = filter;
      stopPolling();
      resetData();
      state.revision = -1;
      state.phase = 'loading';
      state.grouped = false;
      state.total = 0;
      state.filled = 0;
      gallery.dataset.state = 'loading';
      onBeforeFirstLoad();

      if (force) {
        await query('/api/library/summary', { refresh: 1 });
        if (epoch !== generation) return;
      }

      const data = await loadSummary();

      if (data && data.scanning) {
        poll();
      }

      return state.phase;
    }

    async function setFilter(filter) {
      if (filter === state.filter) {
        return;
      }

      state.filter = filter;
      await start();
    }

    function resize() {
      onResize();
    }

    return {
      start,
      refresh() {
        return start({ force: true });
      },
      scrollToPeriod,
      visibleDates,
      setFilter,
      setLayout,
      resize,
      getLoadedItem(id) {
        return state.loaded.get(id) || null;
      },
      rememberItems(list) {
        for (const item of list || []) {
          if (item && item.id) {
            state.loaded.set(item.id, item);
          }
        }
      },
      getState() {
        return state;
      },
      destroy() {
        destroyed = true;
        clearTimeout(aspectTimer);
        resetMotion();
        stopPolling();
        cancelThumbWork();
        window.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onResize);
        galleryWidthObserver?.disconnect();
        gallery.replaceChildren();
      },
    };
  }

  createPhotoStream.geometry = geometry;
  window.createPhotoStream = createPhotoStream;
})();
