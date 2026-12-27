const gallery = document.querySelector('#gallery');
const summary = document.querySelector('#summary');
const refreshButton = document.querySelector('#refreshButton');
const toast = document.querySelector('#toast');
const sourceName = document.querySelector('#sourceName');
const sourcePath = document.querySelector('#sourcePath');
const sourceMeta = document.querySelector('#sourceMeta');

const chooseFolderButton = document.querySelector('#chooseFolderButton');
const topbarFolderButton = document.querySelector('#topbarFolderButton');
const folderList = document.querySelector('#folderList');
const folderSelect = document.querySelector('#folderSelect');
const sidebarCount = document.querySelector('#sidebarCount');
const scanBar = document.querySelector('#scanBar');
const scanText = document.querySelector('#scanText');
const scanFolder = document.querySelector('#scanFolder');
const scanCount = document.querySelector('#scanCount');
const scanFill = document.querySelector('#scanFill');
const scanCancelButton = document.querySelector('#scanCancelButton');
const directButton = document.querySelector('#directButton');
const openModeButtons = document.querySelectorAll('[data-open-mode]');
const viewer = document.querySelector('#viewer');
const viewerClose = document.querySelector('#viewerClose');
const viewerPrev = document.querySelector('#viewerPrev');
const viewerNext = document.querySelector('#viewerNext');
const viewerCounter = document.querySelector('#viewerCounter');
const viewerStage = document.querySelector('#viewerStage');
const viewerMedia = document.querySelector('#viewerMedia');
const viewerSpinner = document.querySelector('#viewerSpinner');
const viewerSpinnerText = document.querySelector('#viewerSpinnerText');
const viewerFilename = document.querySelector('#viewerFilename');
const viewerDate = document.querySelector('#viewerDate');
const viewerZoom = document.querySelector('#viewerZoom');
const viewerDetailsButton = document.querySelector('#viewerDetailsButton');
const viewerHintDesktop = document.querySelector('#viewerHintDesktop');
const viewerHintTouch = document.querySelector('#viewerHintTouch');
const viewerOpenOriginal = document.querySelector('#viewerOpenOriginal');
const viewerLive = document.querySelector('#viewerLive');
const detailsBackdrop = document.querySelector('#detailsBackdrop');
const detailsPanel = document.querySelector('#viewerDetails');
const detailsClose = document.querySelector('#detailsClose');
const detailsContent = document.querySelector('#detailsContent');
const detailsSubtitle = document.querySelector('#detailsSubtitle');

const PHOTO_ICON = `
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="3.25" y="5.25" width="17.5" height="13.5" rx="3.25" stroke="currentColor" stroke-width="1.5"/>
    <circle cx="8.4" cy="10" r="1.45" fill="currentColor"/>
    <path d="M4.8 16.2l4.1-4.05a1.35 1.35 0 0 1 1.9 0l2.2 2.18 1.55-1.53a1.35 1.35 0 0 1 1.9 0l2.75 2.72" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>
`;

const EMPTY_ICON = `
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="3.25" y="5.25" width="17.5" height="13.5" rx="3.25" stroke="currentColor" stroke-width="1.5"/>
    <path d="M8 10.5h8M8 14h5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
  </svg>
`;

const BROWSER_NATIVE_IMAGE_EXTENSIONS = new Set([
  'JPG',
  'JPEG',
  'PNG',
  'WEBP',
  'GIF',
  'BMP',
  'AVIF',
]);

const TRIAL_SOURCE_IMAGE_EXTENSIONS = new Set(['HEIC', 'HEIF', 'HIF']);
const IMAGE_SOURCE_VERDICT_PREFIX = 'album-image-source-v1:';
const imageDisplaySources = new Map();

const MUNICIPALITIES = new Set([
  '北京',
  '上海',
  '天津',
  '重庆',
  '香港',
  '澳门',
]);

function formatCityName(city) {
  return MUNICIPALITIES.has(city) ? `${city}市` : city;
}

const monthDayFormatter = new Intl.DateTimeFormat('zh-CN', {
  month: 'long',
  day: 'numeric',
});

const fullDateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
});

const weekdayFormatter = new Intl.DateTimeFormat('zh-CN', {
  weekday: 'long',
});

const viewerDateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const detailDateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const MIN_SCALE = 1;
const MAX_SCALE = 5;

let items = [];
let activeFolder = 'all';
let streamState = null;
let currentMonth = '';
let beforeUnclassified = null;
const yearExpansion = new Map();
let isLoading = false;
let isChoosingFolder = false;
let openingMedia = false;
let openMode = 'viewer';

try {
  openMode =
    window.localStorage.getItem('album-open-mode') === 'external'
      ? 'external'
      : 'viewer';
} catch {
}
let toastTimer = null;
let currentIndex = -1;
let viewerItem = null;
let viewerPrevItem = null;
let viewerNextItem = null;
let viewerPosition = { index: -1, total: 0 };
let lastFocusedElement = null;
let videoElement = null;
let scale = 1;
let panX = 0;
let panY = 0;
let gesture = null;
let suppressStageClick = false;
let viewerRenderToken = 0;
let detailsOpen = false;
let videoWasPlayingBeforeDetails = false;
let pendingPhotoId = new URLSearchParams(window.location.search).get('photo');

function pad(value) {
  return String(value).padStart(2, '0');
}

function formatDay(date) {
  const now = new Date();
  const formatter =
    date.getFullYear() === now.getFullYear()
      ? monthDayFormatter
      : fullDateFormatter;

  return formatter.format(date);
}

function formatViewerDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : viewerDateFormatter.format(date);
}

function formatDuration(seconds) {
  const total = Math.max(1, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return (hours ? hours + ':' + pad(minutes) : minutes) + ':' + pad(total % 60);
}

function formatBytes(bytes) {
  const value = Number(bytes);

  if (!Number.isFinite(value) || value < 0) {
    return '—';
  }

  if (value < 1024) {
    return `${value} B`;
  }

  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }

  if (value < 1024 * 1024 * 1024) {
    return `${(value / 1024 / 1024).toFixed(2)} MB`;
  }

  return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatDetailDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : detailDateFormatter.format(date);
}

function syncOpenModeButtons() {
  for (const button of openModeButtons) {
    const isActive = button.dataset.openMode === openMode;
    button.classList.toggle('is-active', isActive);
    button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  }
}

syncOpenModeButtons();

function setOpenMode(mode) {
  openMode = mode === 'viewer' ? 'viewer' : 'external';
  syncOpenModeButtons();

  try {
    window.localStorage.setItem('album-open-mode', openMode);
  } catch {
  }

  showToast(
    openMode === 'viewer'
      ? '在相册内打开'
      : '使用系统播放器和照片查看器'
  );
}

function desktopFileAction(item,action) {
  const host=window.chrome.webview;
  return new Promise((resolve,reject)=>{
    function finish(error) {
      clearTimeout(timer);
      host.removeEventListener('message',receive);
      if(error) reject(new Error(error));
      else resolve();
    }
    function receive({data}) {
      if(typeof data!=='string' || !data.startsWith('file-result:')) return;
      const result=data.slice('file-result:'.length);
      finish(result==='ok'?null:result);
    }
    const timer=setTimeout(()=>finish('文件操作超时，请重试'),20000);
    host.addEventListener('message',receive);
    host.postMessage('file:'+action+':'+item.id);
  });
}

async function openOriginal(item,action) {
  if (openingMedia) {
    return;
  }

  openingMedia = true;

  try {
    if (window.lumeraFrame && window.chrome?.webview && (action || item.type==='image')) {
      await desktopFileAction(item,action || 'system');
      return;
    }
    const response = await fetch(
      `/api/open/${encodeURIComponent(item.id)}` + (action ? '?action='+action : ''),
      {
        method: 'POST',
        headers: { Accept: 'application/json' },
      }
    );
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(data?.error || `打开原文件失败（${response.status}）`);
    }

    if (action) {
      showToast(action==='reveal'?'已在文件资源管理器中定位':'已用系统默认应用打开');
      return;
    }
    showToast(
      data.app === 'potplayer'
        ? '已用 PotPlayer 打开原视频'
        : item.type === 'video'
          ? '已用系统默认播放器打开原视频'
          : '已用系统照片工具打开原图'
    );
  } catch (error) {
    console.error(error);
    showToast(error.message || '打开原文件失败');
  } finally {
    openingMedia = false;
  }
}

function handleCardOpen(item) {
  if (!item) {
    return;
  }

  if (openMode === 'viewer') {
    openViewer(item.id);
    return;
  }

  openOriginal(item);
}

function formatCodec(codec) {
  if (!codec) {
    return '未记录';
  }

  if (/^(hvc1|hev1)/i.test(codec)) {
    return 'HEVC（H.265）';
  }

  if (/^(avc1|avc3)/i.test(codec)) {
    return 'H.264';
  }

  if (/^vp0?9/i.test(codec)) {
    return 'VP9';
  }

  if (/^av01/i.test(codec)) {
    return 'AV1';
  }

  return codec;
}

function formatDateSource(source) {
  if (source === 'exif') {
    return '照片 EXIF';
  }

  if (source === 'filename') {
    return '文件名';
  }

  return '文件修改时间';
}

function isViewerOpen() {
  return viewer.classList.contains('is-open');
}

function getCurrentItem() {
  return viewerItem || items[currentIndex] || null;
}

function showToast(message) {
  window.clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add('is-visible');

  toastTimer = window.setTimeout(() => {
    toast.classList.remove('is-visible');
  }, 2400);
}

function updateSource(source) {
  if (!source) {
    return;
  }

  const name = source.name || '照片文件夹';
  sourceName.textContent = name;
  sourcePath.textContent = source.path || '';
  sourcePath.title = source.path || '';
  sourceMeta.textContent = !source.exists
    ? '文件夹不存在，请重新选择'
    : '本地文件夹';
  topbarFolderButton.title = source.path || '选择照片文件夹';
  chooseFolderButton.textContent = source.isDefault
    ? '选择照片文件夹'
    : '更换文件夹';
}

// Build navigation from the same local dates as the visible day headers.
// A photo can be filed in a different month from the day it was taken.
function timelineFolders(days) {
  const years = new Map();
  for (const day of days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day.key)) continue;
    const key = day.key.slice(0, 7);
    const year = Number(key.slice(0, 4));
    const month = Number(key.slice(5));
    if (!years.has(year)) {
      years.set(year, {year, key: 'year-' + year, label: year + ' 年', count: 0, months: []});
    }
    const group = years.get(year);
    group.count += day.count;
    if (group.months.at(-1)?.key !== key) {
      group.months.push({key, month, label: month + ' 月', count: 0});
    }
    group.months.at(-1).count += day.count;
  }
  return [...years.values()];
}

function markMonth(month, force = false) {
  if (activeFolder === 'unclassified') return;
  if (!force && currentMonth === month) return;
  currentMonth = month;
  folderList.querySelector('[aria-current]')?.removeAttribute('aria-current');
  if (month) {
    const item = folderList.querySelector('[data-folder="' + month + '"]');
    if (item && !item.parentElement.hidden) item.setAttribute('aria-current', 'location');
  }
  folderSelect.value = month || activeFolder;
}

function createFolderButton({ key, label, count, className }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'folder-item';
  button.dataset.folder = key;

  if (className) {
    button.classList.add(className);
  }

  const labelElement = document.createElement('span');
  labelElement.className = 'folder-label';
  labelElement.textContent = label;

  const countElement = document.createElement('span');
  countElement.className = 'folder-count';
  countElement.textContent = String(count);

  button.append(labelElement, countElement);
  button.addEventListener('click', () => {
    setActiveFolder(key);
  });

  return button;
}

function addFolderOption(key, label, count) {
  const option = document.createElement('option');
  option.value = key;
  option.textContent = `${label}（${count}）`;
  folderSelect.append(option);
}

function appendYear(year, initialYear) {
  const row = createFolderButton({...year, className:'is-year'});
  const months = document.createElement('div');
  months.id = 'months-' + year.year;
  row.setAttribute('aria-controls', months.id);
  if (!yearExpansion.has(year.key)) yearExpansion.set(year.key, year.year === initialYear);
  months.hidden = !yearExpansion.get(year.key);
  row.setAttribute('aria-expanded', String(!months.hidden));
  folderList.append(row, months);
  return months;
}

function renderFolderNavigation(data) {
  folderList.replaceChildren();
  folderSelect.replaceChildren();

  folderList.append(
    createFolderButton({
      key: 'all',
      label: '全部照片',
      count: data.total,
      className: 'is-all',
    })
  );
  addFolderOption('all', '全部照片', data.total);

  const initialYear = Number(stream.visibleDates()?.first.slice(0,4));
  for (const year of data.folders || []) {
    const months = appendYear(year, initialYear);
    addFolderOption(year.key, year.label, year.count);

    for (const month of year.months) {
      months.append(
        createFolderButton({
          key: month.key,
          label: month.label,
          count: month.count,
          className: 'is-month',
        })
      );
      addFolderOption(
        month.key,
        `${year.year} 年 ${month.month} 月`,
        month.count
      );
    }
  }

  if (data.uncategorizedCount > 0) {
    folderList.append(
      createFolderButton({
        key: 'unclassified',
        label: '未分类',
        count: data.uncategorizedCount,
        className: 'is-uncategorized',
      })
    );
    addFolderOption('unclassified', '未分类', data.uncategorizedCount);
  }

  if (!data.folders?.length && !data.uncategorizedCount) {
    const hint = document.createElement('p');
    hint.className = 'folder-empty';
    hint.textContent = data.scanning ? '正在整理时间轴…' : '暂无照片';
    folderList.append(hint);
  }

  sidebarCount.textContent = `${data.total} 项`;
  updateFolderSelection();
}

function updateFolderSelection() {
  paintNavigation();
  for (const button of folderList.querySelectorAll('.is-all, .is-uncategorized')) {
    const isActive = button.dataset.folder === activeFolder;
    button.classList.toggle('is-active', isActive);
    button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  }

  folderSelect.value = currentMonth || activeFolder;
}

function updateSummary() {
  if (!streamState) {
    return;
  }


  if (streamState.phase === 'error') {
    summary.textContent = '读取相册失败';
    return;
  }

  if (!streamState.total) {
    summary.textContent = '0 个项目';
    return;
  }

  const parts = [];

  if (streamState.imageCount) {
    parts.push(`${streamState.imageCount} 张照片`);
  }

  if (streamState.videoCount) {
    parts.push(`${streamState.videoCount} 个视频`);
  }

  if (activeFolder !== 'all') {
    parts.push('未分类');
  }

  summary.textContent = parts.join(' · ');
}

async function setActiveFolder(key) {
  if (isViewerOpen()) closeViewer();
  if (key.startsWith('year-')) {
    const row = folderList.querySelector('[data-folder="' + key + '"]');
    if (!row) return;
    const months = document.getElementById(row.getAttribute('aria-controls'));
    const open = months.hidden || activeFolder === 'unclassified';
    yearExpansion.set(key, open);
    months.hidden = !open;
    row.setAttribute('aria-expanded', String(open));
    markMonth(currentMonth, true);
    if (!open) return;
  }
  if (activeFolder === 'unclassified' && key !== 'all') {
    const previous = beforeUnclassified;
    beforeUnclassified = null;
    activeFolder = 'all';
    category = previous.category;
    controls.search.value = previous.query;
    if (descending !== previous.descending) {
      descending = previous.descending;
      localStorage.setItem('lumera.order', descending ? 'desc' : 'asc');
    }
    await updateView();
    if (activeFolder !== 'all' || stream.getState().phase !== 'ready') return;
    if (key === 'unclassified') {
      window.scrollTo(0, previous.top);
      return;
    }
  }
  if (key !== 'all' && key !== 'unclassified') {
    stopHover();
    const period = key.replace(/^year-/, '');
    if (!stream.scrollToPeriod(period)) showToast('当前列表没有这个时间段的照片或视频');
    return;
  }
  beforeUnclassified = key === 'unclassified'
    ? {category, descending, query:controls.search.value, top:window.scrollY} : null;
  activeFolder = key;
  category = 'all';
  controls.search.value = '';
  updateView();
}

const LIVE_HOVER_DELAY = 350;

function isLivePhoto(item) {
  return Boolean(item && item.type === 'image' && item.livePhoto && item.liveVideoUrl);
}

function canHoverPreview() {
  return (
    document.querySelector('#hoverEnabled').getAttribute('aria-pressed') === 'true' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches
  );
}

function createLiveBadge() {
  const badge = document.createElement('span');
  badge.className = 'live-badge';
  badge.setAttribute('aria-hidden', 'true');
  badge.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-live"/></svg>';
  return badge;
}

let cancelHover = null;
function stopHover() { cancelHover?.(); }
document.addEventListener('visibilitychange', stopHover);
window.addEventListener('blur', stopHover);
window.addEventListener('pagehide', stopHover);

function attachLivePreview(card, item) {
  let delay, playTimer, video;
  function removeVideo() {
    clearTimeout(playTimer);
    const old = video;
    video = null;
    if (!old) return;
    old.pause();
    old.removeAttribute('src');
    old.load();
    old.remove();
    card.classList.remove('is-live-playing');
  }
  function stop() {
    clearTimeout(delay);
    if (cancelHover === stop) cancelHover = null;
    removeVideo();
  }
  function start(url, wait) {
    if (cancelHover !== stop || !card.isConnected || isViewerOpen()) return stop();
    removeVideo();
    const clip = document.createElement('video');
    video = clip;
    clip.className = 'card-live-video';
    clip.muted = clip.defaultMuted = clip.playsInline = true;
    clip.preload = 'auto';
    clip.setAttribute('aria-hidden', 'true');
    const failed = () => {
      if (video !== clip) return;
      if (url.endsWith('&native=1')) start(item.liveVideoUrl + '?hover=1', 0);
      else stop();
    };
    clip.addEventListener('playing', () => {
      if (video !== clip) return;
      card.classList.add('is-live-playing');
    });
    clip.addEventListener('error', failed, {once:true});
    clip.addEventListener('ended', () => { if (video === clip) stop(); });
    clip.src = url;
    card.append(clip);
    playTimer = setTimeout(() => {
      if (video === clip) clip.play().catch(failed);
    }, wait);
  }
  card.addEventListener('pointerenter', event => {
    if (event.pointerType === 'touch' || !canHoverPreview() || isViewerOpen() || fileTarget) return;
    stopHover();
    cancelHover = stop;
    delay = setTimeout(() => {
      const native = (!item.liveVideoCodec || /^(hevc|hvc1|hev1)(\.|$)/i.test(item.liveVideoCodec)) &&
        document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"');
      start(item.liveVideoUrl + '?hover=1' + (native ? '&native=1' : ''), LIVE_HOVER_DELAY - 180);
    }, 180);
  });
  for (const name of ['pointerleave','pointercancel','focus','click']) card.addEventListener(name,stop);
  card.__teardown = stop;
  return stop;
}

function createImageCard(item, options = {}) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'media-card is-image';
  card.setAttribute('aria-label', `照片：${item.name}`);

  const shimmer = document.createElement('span');
  shimmer.className = 'thumb-shimmer';
  shimmer.setAttribute('aria-hidden', 'true');

  const image = document.createElement('img');
  image.alt = '';
  image.decoding = 'async';

  image.addEventListener('load', () => {
    card.classList.remove('has-error');
    card.classList.add('is-loaded');
  });
  image.addEventListener('error', () => {
    if (!image.hasAttribute('src')) return;
    card.classList.remove('is-loaded');
    card.classList.add('has-error');
  });

  if (!options.deferThumbnail) {
    image.loading = 'lazy';
    image.src = item.thumbUrl;
  }

  const fallback = document.createElement('span');
  fallback.className = 'image-fallback';
  fallback.innerHTML = PHOTO_ICON;

  card.append(shimmer, image, fallback);

  if (isLivePhoto(item)) {
    card.classList.add('is-live');
    card.setAttribute(
      'aria-label',
      `实况照片：${item.name}（带 ${item.liveVideoName || '同名视频'}）`
    );
    card.append(createLiveBadge());
    attachLivePreview(card, item);
  }

  card.addEventListener('click', () => {
    handleCardOpen(item);
  });

  return card;
}

function createVideoCard(item, options = {}) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'media-card is-video';
  card.setAttribute('aria-label', `视频：${item.name}`);

  const shimmer = document.createElement('span');
  shimmer.className = 'thumb-shimmer';
  shimmer.setAttribute('aria-hidden', 'true');

  const poster = document.createElement('img');
  poster.className = 'video-poster';
  poster.alt = '';
  poster.decoding = 'async';

  poster.addEventListener('load', () => {
    card.classList.remove('poster-error');
    card.classList.add('has-poster');
  });
  poster.addEventListener('error', () => {
    if (!poster.hasAttribute('src')) return;
    card.classList.remove('has-poster');
    card.classList.add('poster-error');
  });

  if (!options.deferThumbnail) {
    poster.loading = 'lazy';
    poster.src = item.thumbUrl;
  }

  const label = document.createElement('span');
  label.className = 'video-label';
  label.hidden = true;
  card.append(shimmer, poster, label);

  function showDuration(duration) {
    if (!(duration > 0 && Number.isFinite(duration))) return;
    label.textContent = formatDuration(duration);
    label.hidden = false;
    card.setAttribute('aria-label', '视频：' + item.name + '，' + label.textContent);
  }
  if (item.duration > 0) showDuration(item.duration);
  else {
    const url = item.thumbUrl.replace('/api/thumb/', '/api/duration/');
    fetch(url).then(r => r.ok ? r.json() : null).then(showDuration).catch(() => {});
  }

  card.addEventListener('click', () => {
    handleCardOpen(item);
  });

  return card;
}

function createMediaCard(item, options = {}) {
  const card =
    item.type === 'video'
      ? createVideoCard(item, options)
      : createImageCard(item, options);

  card.__itemKey = itemRenderKey(item);
  card.dataset.filename = item.name;
  card.setAttribute('aria-haspopup','menu');
  card.addEventListener('contextmenu',event=>showFileMenu(event,card,item));
  addFavorite(card, item);
  return card;
}

const fileMenu = document.querySelector('#fileMenu');
let fileTarget;
function hideFileMenu(restore=false) {
  if (!fileTarget) return;
  const {card}=fileTarget;
  fileTarget=null;
  fileMenu.hidden=true;
  if (restore && card.isConnected) card.focus({preventScroll:true});
}

function showFileMenu(event,card,item) {
  event.preventDefault();
  stopHover();
  fileTarget={card,item};
  document.querySelector('#fileMenuName').textContent=item.name;
  fileMenu.hidden=false;
  const rect=card.getBoundingClientRect();
  const keyboard=!event.clientX && !event.clientY;
  const x=keyboard?rect.left+12:event.clientX;
  const y=keyboard?rect.top+12:event.clientY;
  fileMenu.style.left=Math.max(8,Math.min(x,document.documentElement.clientWidth-fileMenu.offsetWidth-8))+'px';
  fileMenu.style.top=Math.max(8,Math.min(y,innerHeight-fileMenu.offsetHeight-8))+'px';
  fileMenu.querySelector('button').focus({preventScroll:true});
}
fileMenu.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if (!button || !fileTarget) return;
  const {item}=fileTarget;
  hideFileMenu(true);
  openOriginal(item,button.dataset.action);
});
fileMenu.addEventListener('keydown',event=>{
  if (event.key==='Escape' || event.key==='Tab') {
    if (event.key==='Escape') event.preventDefault();
    hideFileMenu(true);
  } else if (['ArrowUp','ArrowDown','Home','End'].includes(event.key)) {
    event.preventDefault();
    const items=[...fileMenu.querySelectorAll('button')];
    const next=items.indexOf(document.activeElement)+(event.key==='ArrowUp'?-1:1);
    items[event.key==='Home'?0:event.key==='End'?items.length-1:(next+items.length)%items.length].focus();
  }
});
document.addEventListener('pointerdown',event=>{
  if (fileTarget && !fileMenu.contains(event.target)) hideFileMenu();
},true);
for (const name of ['blur','scroll','resize']) window.addEventListener(name,()=>hideFileMenu());

function itemRenderKey(item) {
  if (!item) {
    return '';
  }

  return [
    item.id,
    item.type,
    item.thumbUrl,
    item.livePhoto ? 'live' : '-',
    item.liveVideoId || '-',
    item.liveVideoCodec || '-',
    item.liveVideoDuration === null || item.liveVideoDuration === undefined
      ? '-'
      : Math.round(item.liveVideoDuration),
    item.duration === null || item.duration === undefined
      ? '-'
      : Math.round(item.duration),
  ].join('|');
}

function buildDayHeader(day) {
  const date = new Date(`${day.key}T00:00:00`);
  const valid = !Number.isNaN(date.getTime());

  const header = document.createElement('div');
  header.className = 'day-header';

  const title = document.createElement('div');
  title.className = 'day-title';

  const dateElement = document.createElement('span');
  dateElement.className = 'day-date';
  dateElement.textContent = valid ? fullDateFormatter.format(date) : day.key;

  const weekday = document.createElement('span');
  weekday.className = 'day-weekday';
  weekday.textContent = valid ? weekdayFormatter.format(date) : '';

  title.append(dateElement, weekday);

  if (day.city) {
    const location = document.createElement('span');
    location.className = 'day-location';
    location.textContent = `· ${formatCityName(day.city)}`;
    title.append(location);
  }

  const count = document.createElement('span');
  count.className = 'day-count';
  count.textContent = `${day.count} 个项目`;

  header.append(title, count);
  return header;
}

async function fetchJson(url) {
  const response = await fetch(url, {
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return response.json();
}

function loadedItemsInViewOrder() {
  const state = stream.getState();
  const list = [];

  for (const item of state.items) {
    if (item) {
      list.push(item);
    }
  }

  return list;
}

function syncFolderNavigation(info) {
  // Keep the previous timeline reachable while browsing unclassified items.
  if (activeFolder === 'unclassified') {
    folderList.querySelector('[aria-current]')?.removeAttribute('aria-current');
    currentMonth = '';
    updateFolderSelection();
    return;
  }
  const state = stream.getState();
  currentMonth = '';
  renderFolderNavigation({
    total: info.total,
    folders: info.grouped ? timelineFolders(state.days) : [],
    scanning: info.scanning,
    uncategorizedCount: info.uncategorizedCount || 0,
  });
  if (info.grouped) markMonth(stream.visibleDates()?.first.slice(0, 7) || '');
}

function applyStreamState(info) {
  if (streamState?.scanning && info.phase === 'ready' && viewerItem) {
    refreshOpenViewer(viewerItem.id, viewerRenderToken);
  }
  streamState = info;
  items = loadedItemsInViewOrder();

  if (info.source) {
    updateSource(info.source);
  }

  gallery.dataset.state = info.phase === 'ready' ? 'ready' : 'loading';
  gallery.setAttribute('aria-busy', String(info.scanning));
  if (info.scanning || info.phase === 'canceled') {
    renderScan(info);
    if (!info.scanning) return;
  } else {
    scanBar.hidden = true;
    updateSummary();
    if (info.phase === 'error') return;
  }
  syncFolderNavigation(info);
}

const stream = window.createPhotoStream({
  gallery,
  renderCard: (item, options) => createMediaCard(item, options),
  itemKey: itemRenderKey,
  renderDayHeader: buildDayHeader,
  fetchJson,
  renderEmptyState: () => buildEmptyCard(),
  renderErrorState: () => buildErrorCard(),
  onBeforeFirstLoad: () => {
    gallery.dataset.state = 'loading';
    gallery.setAttribute('aria-busy', 'true');
  },
  onStateChange: applyStreamState,
  onVisibleDates(dates) {
    markMonth(dates?.first.slice(0, 7) || '');
    dateRail.updateDates(dates);
  },
});

function createStateCard({ icon, title, description, buttonLabel, onAction }) {
  const card = document.createElement('div');
  card.className = 'state-card';

  const iconElement = document.createElement('div');
  iconElement.className = 'state-icon';
  iconElement.innerHTML = icon;

  const heading = document.createElement('h2');
  heading.textContent = title;

  const paragraph = document.createElement('p');
  paragraph.innerHTML = description;

  card.append(iconElement, heading, paragraph);

  if (buttonLabel && onAction) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'state-button';
    button.textContent = buttonLabel;
    button.addEventListener('click', onAction);
    card.append(button);
  }

  return card;
}

function buildEmptyCard() {
  if (controls.search.value || category !== 'all') {
    return createStateCard({
      icon: EMPTY_ICON,
      title: controls.search.value ? '没有匹配的照片或视频' : '暂无' + controls.title.textContent,
      description: category === 'favorites' && !controls.search.value ? '点击缩略图上的心形即可收藏。' : '',
      buttonLabel: '所有照片',
      onAction: () => browse('all'),
    });
  }
  const hasAnyItems = (streamState?.total || 0) > 0;

  return hasAnyItems
    ? createStateCard({
        icon: EMPTY_ICON,
        title: '暂无照片',
        description: `“未分类”里还没有图片或视频。<br>可以切换到其他年月，或查看全部照片。`,
        buttonLabel: '查看全部照片',
        onAction: () => setActiveFolder('all'),
      })
    : createStateCard({
        icon: EMPTY_ICON,
        title: '文件夹为空',
        description:
          '换一个包含照片的文件夹试试。<br>支持 JPG、PNG、HEIC、MOV 等常见格式。',
        buttonLabel: '选择照片文件夹',
        onAction: chooseFolder,
      });
}

function buildErrorCard() {
  return createStateCard({
    icon: '<span aria-hidden="true">!</span>',
    title: '相册读取失败',
    description:
      '请确认照片文件夹仍然存在，<br>或者重新选择一个文件夹。',
    buttonLabel: '重新选择文件夹',
    onAction: chooseFolder,
  });
}

function showSpinner(message = '正在加载…') {
  viewerSpinnerText.textContent = message;
  viewerSpinner.hidden = false;
}

function hideSpinner() {
  viewerSpinner.hidden = true;
}

function stopVideo() {
  if (!videoElement) {
    return;
  }

  try {
    videoElement.pause();
    videoElement.removeAttribute('src');
    videoElement.load();
  } catch {
  }

  videoElement = null;
}

let liveVideoElement = null;

function stopLiveVideo() {
  viewerMedia.classList.remove('is-live-playing');


  if (!liveVideoElement) {
    return;
  }

  const video = liveVideoElement;
  liveVideoElement = null;

  try {
    video.pause();
    video.removeAttribute('src');
    video.remove();
  } catch {
  }
}

function playLivePhoto() {
  const item = getCurrentItem();

  if (!isLivePhoto(item) || !viewerMedia.querySelector('img')) {
    return;
  }

  if (liveVideoElement) {
    stopLiveVideo();
    return;
  }

  const video = document.createElement('video');
  video.className = 'viewer-live-video';
  video.playsInline = true;
  video.autoplay = true;
  video.preload = 'auto';
  video.setAttribute('aria-label', `${item.name} 的实况视频`);

  const finish = () => {
    if (liveVideoElement === video) {
      hideSpinner();
    }
  };

  video.addEventListener('canplay', () => {
    if (liveVideoElement !== video) return;
    finish();
    viewerMedia.classList.add('is-live-playing');
  });
  video.addEventListener('ended', () => {
    if (liveVideoElement === video) stopLiveVideo();
  });
  const failed = () => {
    if (liveVideoElement !== video) return;
    stopLiveVideo();
    hideSpinner();
    showToast('实况视频无法播放');
  };
  video.addEventListener('error', failed);
  showSpinner('正在准备实况视频…');
  liveVideoElement = video;
  viewerMedia.append(video);
  video.src = item.liveVideoUrl;
  video.play().catch(failed);
}

function applyTransform() {
  viewerMedia.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${scale})`;
  viewerMedia.classList.toggle('is-zoomed', scale > 1.01);
  viewerZoom.hidden = scale <= 1.01;
  viewerZoom.textContent = `${Math.round(scale * 100)}%`;
}

function getStageContentCenter() {
  const rect = viewerStage.getBoundingClientRect();
  const style = window.getComputedStyle(viewerStage);
  const left = Number.parseFloat(style.paddingLeft) || 0;
  const right = Number.parseFloat(style.paddingRight) || 0;
  const top = Number.parseFloat(style.paddingTop) || 0;
  const bottom = Number.parseFloat(style.paddingBottom) || 0;

  return {
    x: rect.left + left + (rect.width - left - right) / 2,
    y: rect.top + top + (rect.height - top - bottom) / 2,
  };
}

function clampPan() {
  if (scale <= 1.01 || !viewerMedia.offsetWidth) {
    panX = 0;
    panY = 0;
    return;
  }

  const style = window.getComputedStyle(viewerStage);
  const horizontalPadding =
    (Number.parseFloat(style.paddingLeft) || 0) +
    (Number.parseFloat(style.paddingRight) || 0);
  const verticalPadding =
    (Number.parseFloat(style.paddingTop) || 0) +
    (Number.parseFloat(style.paddingBottom) || 0);
  const availableWidth = Math.max(1, viewerStage.clientWidth - horizontalPadding);
  const availableHeight = Math.max(1, viewerStage.clientHeight - verticalPadding);
  const maxX = Math.max(0, (viewerMedia.offsetWidth * scale - availableWidth) / 2);
  const maxY = Math.max(0, (viewerMedia.offsetHeight * scale - availableHeight) / 2);

  panX = Math.min(maxX, Math.max(-maxX, panX));
  panY = Math.min(maxY, Math.max(-maxY, panY));
}

function resetZoom({ animate = false } = {}) {
  scale = 1;
  panX = 0;
  panY = 0;

  if (animate) {
    viewerMedia.classList.add('is-resetting');
    applyTransform();
    window.setTimeout(() => {
      viewerMedia.classList.remove('is-resetting');
    }, 240);
  } else {
    viewerMedia.classList.remove('is-resetting');
    applyTransform();
  }
}

function zoomAt(nextScale, clientX, clientY) {
  const item = getCurrentItem();

  if (!isViewerOpen() || !item || item.type !== 'image') {
    return;
  }

  const clampedScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, nextScale));

  if (Math.abs(clampedScale - scale) < 0.001) {
    return;
  }

  const center = getStageContentCenter();
  const pointerX = clientX - center.x;
  const pointerY = clientY - center.y;
  const ratio = clampedScale / scale;

  if (clampedScale <= 1.001) {
    panX = 0;
    panY = 0;
  } else {
    panX = pointerX - (pointerX - panX) * ratio;
    panY = pointerY - (pointerY - panY) * ratio;
  }

  scale = clampedScale;
  clampPan();
  applyTransform();
}

function needsConvertedPreview(item) {
  return (
    Boolean(item) &&
    item.type === 'image' &&
    !BROWSER_NATIVE_IMAGE_EXTENSIONS.has(item.extension)
  );
}

function isHeifImage(item) {
  return (
    Boolean(item) &&
    item.type === 'image' &&
    TRIAL_SOURCE_IMAGE_EXTENSIONS.has(String(item.extension || '').toUpperCase())
  );
}

function imageSourceVerdictKey(extension) {
  return `${IMAGE_SOURCE_VERDICT_PREFIX}${String(extension || '').toUpperCase()}`;
}

function imageSourceProven(item) {
  try {
    return (
      window.sessionStorage.getItem(imageSourceVerdictKey(item.extension)) === '1'
    );
  } catch {
    return false;
  }
}

function rememberImageSourceWorks(item) {
  try {
    window.sessionStorage.setItem(imageSourceVerdictKey(item.extension), '1');
  } catch {
  }
}

function clearImageSourceVerdicts() {
  try {
    const keys = [];

    for (let index = 0; index < window.sessionStorage.length; index += 1) {
      const key = window.sessionStorage.key(index);

      if (key && key.startsWith(IMAGE_SOURCE_VERDICT_PREFIX)) {
        keys.push(key);
      }
    }

    for (const key of keys) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
  }
}

function isImageSourceTrial(item) {
  return directFirst && isHeifImage(item) && !imageSourceProven(item);
}

function viewerImageUrl(item) {
  if (!item || item.type !== 'image') {
    return null;
  }

  if (isHeifImage(item)) {
    if (!directFirst) {
      return item.previewUrl || item.fileUrl || null;
    }

    return item.fileUrl || item.previewUrl || null;
  }

  if (needsConvertedPreview(item)) {
    return item.previewUrl || item.fileUrl;
  }

  return item.fileUrl || item.previewUrl || null;
}

function imageSourceLabelFor(item) {
  const shown = imageDisplaySources.get(item?.id);
  const fromSource =
    shown === 'source' ||
    (shown !== 'preview' && Boolean(item?.fileUrl) && viewerImageUrl(item) === item.fileUrl);

  return fromSource
    ? '源文件（未经转换）'
    : '兼容预览';
}

const PRELOAD_MAX_BYTES = 8 * 1024 * 1024;
const preloadedNeighborImages = [];
let flipDirection = 0;
let previewTimer;

function preloadNeighbors() {
  preloadedNeighborImages.length = 0;
  window.clearTimeout(previewTimer);
  const ahead = flipDirection > 0 ? viewerNextItem : viewerPrevItem;
  if (flipDirection && isHeifImage(ahead) && ahead.previewUrl &&
      !(directFirst && imageSourceProven(ahead)) && !navigator.connection?.saveData) {
    previewTimer = window.setTimeout(() => {
      if (!isViewerOpen()) return;
      const next = new Image();
      next.fetchPriority = 'low';
      next.src = ahead.previewUrl;
      preloadedNeighborImages.push(next);
    }, 220);
  }

  for (const item of [viewerPrevItem, viewerNextItem]) {
    const heifWillShowSource =
      directFirst && isHeifImage(item) && imageSourceProven(item);

    if (needsConvertedPreview(item) && !heifWillShowSource) {
      continue;
    }

    const url = viewerImageUrl(item);

    if (!url) {
      continue;
    }

    if (Number(item.size) > PRELOAD_MAX_BYTES) {
      continue;
    }

    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    preloadedNeighborImages.push(image);
  }
}

function showViewerError(message) {
  hideSpinner();
  const box = document.createElement('div');
  box.className = 'viewer-error';
  box.textContent = message;
  viewerMedia.replaceChildren(box);
}

function renderImageInViewer(item, renderToken) {
  const willShowSource = viewerImageUrl(item) === item.fileUrl;

  showSpinner(
    willShowSource
      ? isImageSourceTrial(item)
        ? '正在打开原图…'
        : '正在加载照片…'
      : '正在生成预览…'
  );
  resetZoom();

  const image = document.createElement('img');
  image.className = 'viewer-image';
  image.alt = item.name;
  image.draggable = false;
  let usedFallback = false;
  let showingSource = willShowSource;
  let allowPreviewFallback =
    willShowSource &&
    (BROWSER_NATIVE_IMAGE_EXTENSIONS.has(item.extension) || isHeifImage(item));

  image.addEventListener('load', () => {
    if (renderToken !== viewerRenderToken) {
      return;
    }

    imageDisplaySources.set(item.id, showingSource ? 'source' : 'preview');

    if (showingSource && isHeifImage(item)) {
      rememberImageSourceWorks(item);
    }

    hideSpinner();
    clampPan();
    applyTransform();
  });

  image.addEventListener('error', () => {
    if (renderToken !== viewerRenderToken) {
      return;
    }

    if (allowPreviewFallback && item.previewUrl) {
      allowPreviewFallback = false;
      showingSource = false;
      imageDisplaySources.set(item.id, 'preview');
      showSpinner(
        isHeifImage(item)
          ? '正在转换 HEIC…'
          : '正在加载预览图…'
      );
      image.src = item.previewUrl;
      return;
    }

    if (!usedFallback && item.thumbUrl) {
      usedFallback = true;
      showingSource = false;
      showSpinner('正在加载缩略图…');
      image.src = item.thumbUrl;
      return;
    }

    showViewerError('这张图片暂时无法显示');
  });

  image.src = viewerImageUrl(item);
  viewerMedia.append(image);
  applyTransform();
}

const DIRECT_VIDEO_CODECS = new Set(['h264', 'avc1', 'vp8', 'vp9', 'av01', 'av1']);
const PROBED_VIDEO_CODECS = new Set(['hevc', 'hvc1', 'hev1', 'h265']);
const DIRECT_VIDEO_FAILURES_KEY = 'album-direct-video-failures-v1';
const VIDEO_PROBE_KEY_PREFIX = 'album-video-probe-v1:';
const DIRECT_ATTEMPT_TIMEOUT_MS = 5000;
const directSettingKey = 'album-direct-source-first';
const legacyDirectSettingKey = 'album-direct-video-first';

let directFirst = true;
let directVideoFailures = loadDirectVideoFailures();
const videoPlaybackModes = new Map();

const VIDEO_PROBE_YES = 'yes';
const VIDEO_PROBE_UNSURE = 'unsure';

function readVideoProbe(key) {
  try {
    const raw = window.sessionStorage.getItem(`${VIDEO_PROBE_KEY_PREFIX}${key}`);

    if (raw === null) {
      return null;
    }

    return raw === '1' ? VIDEO_PROBE_YES : VIDEO_PROBE_UNSURE;
  } catch {
    return null;
  }
}

function writeVideoProbe(key, verdict) {
  try {
    window.sessionStorage.setItem(
      `${VIDEO_PROBE_KEY_PREFIX}${key}`,
      verdict === VIDEO_PROBE_YES ? '1' : '?'
    );
  } catch {
  }
}

function loadDirectVideoFailures() {
  try {
    const raw = window.localStorage.getItem(DIRECT_VIDEO_FAILURES_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function saveDirectVideoFailures() {
  try {
    const values = [...directVideoFailures].slice(-500);
    directVideoFailures = new Set(values);
    window.localStorage.setItem(
      DIRECT_VIDEO_FAILURES_KEY,
      JSON.stringify(values)
    );
  } catch {
  }
}

function loadDirectSetting() {
  try {
    const raw =
      window.localStorage.getItem(directSettingKey) ??
      window.localStorage.getItem(legacyDirectSettingKey);

    directFirst = raw === null ? true : raw === '1';
  } catch {
    directFirst = true;
  }

  return directFirst;
}

function setDirectFirst(enabled) {
  directFirst = Boolean(enabled);

  try {
    window.localStorage.setItem(directSettingKey, directFirst ? '1' : '0');
  } catch {
  }

  syncDirectButton();
}

function videoCodecOf(item) {
  return String(item?.videoCodec || '').trim().toLowerCase();
}

function probeVideoCodec(item) {
  const codec = videoCodecOf(item);

  if (!codec) {
    return VIDEO_PROBE_UNSURE;
  }

  const extension = String(item.extension || '').toUpperCase();
  const key = `${codec}|${extension}`;
  const cached = readVideoProbe(key);

  if (cached !== null) {
    return cached;
  }

  const container = extension === 'MOV' ? 'video/quicktime' : 'video/mp4';
  let verdict = VIDEO_PROBE_UNSURE;

  try {
    const probe = document.createElement('video');
    const answer = probe.canPlayType(`${container}; codecs="${codec}"`);

    if (answer === 'probably' || answer === 'maybe') {
      verdict = VIDEO_PROBE_YES;
    }
  } catch {
    verdict = VIDEO_PROBE_UNSURE;
  }

  writeVideoProbe(key, verdict);
  return verdict;
}

function videoPlaybackPlan(item) {
  const url = item?.fileUrl || null;
  const transcodeUrl = item?.videoUrl || item?.fileUrl || null;
  const codec = videoCodecOf(item);

  if (!directFirst) {
    return { mode: 'transcode', url: transcodeUrl, reason: 'setting' };
  }

  if (directVideoFailures.has(item?.id)) {
    return { mode: 'transcode', url: transcodeUrl, reason: 'remembered' };
  }

  if (DIRECT_VIDEO_CODECS.has(codec)) {
    return { mode: 'direct', url, reason: 'native-codec' };
  }

  if (PROBED_VIDEO_CODECS.has(codec)) {
    return {
      mode: 'direct',
      url,
      reason:
        probeVideoCodec(item) === VIDEO_PROBE_YES ? 'probe-ok' : 'probe-unsure',
    };
  }

  return { mode: 'transcode', url: transcodeUrl, reason: 'unsupported-codec' };
}

function clearDirectVideoFailures() {
  directVideoFailures = new Set();
  saveDirectVideoFailures();
}

function rememberDirectVideoFailure(item) {
  if (!item?.id || directVideoFailures.has(item.id)) {
    return;
  }

  directVideoFailures.add(item.id);
  saveDirectVideoFailures();
}

function videoModeLabel(item) {
  const mode = videoPlaybackModes.get(item.id) || videoPlaybackPlan(item).mode;

  return mode === 'direct'
    ? '源文件直出（未经转码）'
    : '转码副本（H.264）';
}

function syncDirectButton() {
  if (!directButton) {
    return;
  }

  directButton.classList.toggle('is-active', directFirst);
  directButton.setAttribute('aria-pressed', directFirst ? 'true' : 'false');
  directButton.title = directFirst ? '已开启直出，优先打开原文件' : '已关闭直出，使用兼容预览';
}

function renderVideoInViewer(item, renderToken) {
  const plan = videoPlaybackPlan(item);

  showSpinner(
    plan.mode === 'direct'
      ? plan.reason === 'probe-unsure'
        ? '正在打开视频…'
        : '正在打开视频…'
      : '正在准备视频，首次播放可能需要十几秒…'
  );
  resetZoom();

  playVideoSource(item, plan, renderToken, {
    allowFallback: plan.mode === 'direct',
  });
}

function playVideoSource(item, plan, renderToken, { allowFallback }) {
  const video = document.createElement('video');
  video.className = 'viewer-video';
  video.controls = true;
  video.playsInline = true;
  video.autoplay = true;
  video.preload = 'auto';
  video.dataset.source = plan.mode;
  video.setAttribute('aria-label', item.name);

  let settled = false;
  let fallbackTimer = null;

  const finishLoading = () => {
    if (settled) {
      return;
    }

    settled = true;

    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }

    if (renderToken === viewerRenderToken) {
      videoPlaybackModes.set(item.id, plan.mode);
      hideSpinner();
    }
  };

  const fallbackToTranscode = () => {
    if (settled || renderToken !== viewerRenderToken) {
      return;
    }

    settled = true;

    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }

    stopVideo();
    viewerMedia.replaceChildren();
    showSpinner('正在转换视频…');
    playVideoSource(
      item,
      { mode: 'transcode', url: item.videoUrl || item.fileUrl, reason: 'fallback' },
      renderToken,
      { allowFallback: false }
    );
  };

  video.addEventListener('loadeddata', finishLoading, { once: true });
  video.addEventListener('canplay', finishLoading, { once: true });
  video.addEventListener('error', () => {
    if (renderToken !== viewerRenderToken) {
      return;
    }

    if (allowFallback) {
      rememberDirectVideoFailure(item);
      fallbackToTranscode();
      return;
    }

    stopVideo();
    showViewerError('视频暂时无法播放');
  });

  if (allowFallback) {
    fallbackTimer = window.setTimeout(() => {
      fallbackTimer = null;
      rememberDirectVideoFailure(item);
      fallbackToTranscode();
    }, DIRECT_ATTEMPT_TIMEOUT_MS);
  }

  video.src = plan.url;
  viewerMedia.append(video);
  videoElement = video;

  const playPromise = video.play();

  if (playPromise && typeof playPromise.catch === 'function') {
    playPromise.catch(() => {
    });
  }
}

async function refreshOpenViewer(id, token) {
  loadViewerNeighbors(id);
  try {
    const data = await fetchJson('/api/library/items-by-ids?ids=' + encodeURIComponent(id));
    const item = data?.items?.[0];
    if (!item || token !== viewerRenderToken || viewerItem?.id !== id) return;
    viewerItem = item;
    updateViewerMetadata(item);
    if (detailsOpen) renderDetails(item);
  } catch {
  }
}

function updateViewerMetadata(item) {
  const live = isLivePhoto(item);
  viewerLive.hidden = !live;

  if (live) {
    const duration = item.liveVideoDuration
      ? ` · ${formatDuration(item.liveVideoDuration)}`
      : '';
    viewerLive.title = `播放实况视频：${item.liveVideoName || ''}${duration}（L）`;
  }

  const dateText = formatViewerDate(item.takenAt);
  viewerDate.textContent = live
    ? `${dateText} · 实况照片${item.liveVideoDuration ? ` · ${formatDuration(item.liveVideoDuration)}` : ''}`
    : item.type === 'video' && item.duration
      ? `${dateText} · ${formatDuration(item.duration)}`
      : dateText;

  if (item.type === 'video') {
    viewerHintDesktop.textContent = '← → 切换 · Esc 关闭';
    viewerHintTouch.textContent = '左右滑动切换';
  } else {
    viewerHintDesktop.textContent = live
      ? '滚轮缩放 · L 播放实况 · ← → 切换 · Esc 关闭'
      : '滚轮缩放 · 双击放大 · ← → 切换 · Esc 关闭';
    viewerHintTouch.textContent = live
      ? '双击放大 · 点"实况"播放 · 左右滑动切换'
      : '双击放大 · 左右滑动切换';
  }
}

function renderViewerItem() {
  const item = getCurrentItem();

  if (!item) {
    return;
  }

  if (detailsOpen) {
    closeDetails({ restoreFocus: false, resumeVideo: false });
  }

  const renderToken = ++viewerRenderToken;

  stopVideo();
  stopLiveVideo();
  viewerMedia.replaceChildren();
  viewerMedia.classList.remove('is-dragging');
  viewerZoom.hidden = true;

  updateViewerNavigation();
  viewerFilename.textContent = item.name;
  viewerOpenOriginal.textContent =
    item.type === 'video' ? 'PotPlayer' : '原图';
  viewerOpenOriginal.title =
    item.type === 'video'
      ? '用 PotPlayer 打开原视频'
      : '用系统照片打开原图';

  updateViewerMetadata(item);

  if (item.type === 'video') {
    renderVideoInViewer(item, renderToken);
  } else {
    renderImageInViewer(item, renderToken);
  }

  preloadNeighbors();
}

function createDetailSection(title, rows) {
  const section = document.createElement('section');
  section.className = 'detail-section';

  const heading = document.createElement('h3');
  heading.textContent = title;
  section.append(heading);

  for (const [label, value] of rows) {
    if (value === null || value === undefined || value === '') {
      continue;
    }

    const row = document.createElement('div');
    row.className = 'detail-row';

    const labelElement = document.createElement('span');
    labelElement.className = 'detail-label';
    labelElement.textContent = label;

    const valueElement = document.createElement('span');
    valueElement.className = 'detail-value';
    valueElement.textContent = String(value);

    row.append(labelElement, valueElement);
    section.append(row);
  }

  return section.children.length > 1 ? section : null;
}

function renderDetails(item) {
  const isVideo = item.type === 'video';
  const isLive = isLivePhoto(item);
  const imageSourceLabel = imageSourceLabelFor(item);
  const sections = [
    createDetailSection('文件', [
      ['文件名', item.name],
      ['格式', `${item.extension} · ${item.mime}`],
      ['大小', formatBytes(item.size)],
      ['分辨率', item.width && item.height ? `${item.width} × ${item.height}` : '未读取到'],
      ...(isVideo ? [] : [['显示来源', imageSourceLabel]]),
      ...(isLive
        ? [['类型', item.liveVideoDuration
            ? `实况照片 · 视频 ${formatDuration(item.liveVideoDuration)}`
            : '实况照片']]
        : []),
      ...(isVideo
        ? [
            ['时长', item.duration ? formatDuration(item.duration) : '未读取到'],
            ['视频编码', formatCodec(item.videoCodec)],
            ['播放方式', videoModeLabel(item)],
          ]
        : []),
    ]),
    isLive
      ? createDetailSection('实况', [
          ['伴随视频', item.liveVideoName || '同名 MOV'],
          ['视频大小', item.liveVideoSize ? formatBytes(item.liveVideoSize) : null],
          ['视频时长', item.liveVideoDuration ? formatDuration(item.liveVideoDuration) : null],
        ])
      : null,
    createDetailSection('时间', [
      ['拍摄时间', formatDetailDate(item.takenAt)],
      ['修改时间', formatDetailDate(item.modifiedAt)],
      ['时间来源', formatDateSource(item.dateSource)],
    ]),
  ].filter(Boolean);

  if (item.device || item.lens) {
    sections.push(
      createDetailSection('设备', [
        ['设备', item.device || '未记录'],
        ['镜头', item.lens || '未记录'],
      ])
    );
  }

  if (
    typeof item.latitude === 'number' &&
    typeof item.longitude === 'number'
  ) {
    sections.push(
      createDetailSection('位置', [
        ['城市', item.city ? formatCityName(item.city) : '未识别'],
        [
          '经纬度',
          `${item.latitude.toFixed(6)}, ${item.longitude.toFixed(6)}`,
        ],
      ])
    );
  }

  detailsSubtitle.textContent = isLive
    ? `实况照片 · ${item.extension}`
    : `${isVideo ? '视频' : '照片'} · ${item.extension}`;
  detailsContent.replaceChildren(...sections.filter(Boolean));
}

function openDetails() {
  const item = getCurrentItem();

  if (!item || detailsOpen) {
    return;
  }

  renderDetails(item);
  detailsOpen = true;
  detailsPanel.hidden = false;
  detailsBackdrop.hidden = false;
  viewerDetailsButton.setAttribute('aria-expanded', 'true');

  if (videoElement && !videoElement.paused) {
    videoWasPlayingBeforeDetails = true;
    videoElement.pause();
  } else {
    videoWasPlayingBeforeDetails = false;
  }

  if (liveVideoElement && !liveVideoElement.paused) {
    liveVideoElement.pause();
  }

  const focusClose = viewerDetailsButton.matches(':focus-visible');

  window.setTimeout(() => {
    if (focusClose) {
      detailsClose.focus({ preventScroll: true });
    } else {
      detailsPanel.focus({ preventScroll: true });
    }
  }, 30);
}

function closeDetails({ restoreFocus = true, resumeVideo = true } = {}) {
  if (!detailsOpen) {
    return;
  }

  detailsOpen = false;
  detailsPanel.hidden = true;
  detailsBackdrop.hidden = true;
  viewerDetailsButton.setAttribute('aria-expanded', 'false');

  if (resumeVideo && videoWasPlayingBeforeDetails && videoElement) {
    videoElement.play().catch(() => {
    });
  }

  videoWasPlayingBeforeDetails = false;

  if (restoreFocus) {
    viewerDetailsButton.focus({ preventScroll: true });
  }
}

function viewerStep(direction) {
  const neighbor = direction > 0 ? viewerNextItem : viewerPrevItem;

  if (neighbor) {
    return neighbor;
  }

  return items[currentIndex + direction] || null;
}

function updateViewerNavigation() {
  const index = viewerPosition.index >= 0 ? viewerPosition.index : currentIndex;
  const total = viewerPosition.total || items.length;

  viewerCounter.textContent = total > 0 ? `${Math.max(1, index + 1)} / ${total}` : '';

  const canGoPrevious =
    Boolean(viewerPrevItem) || (currentIndex > 0 && currentIndex < items.length);
  const canGoNext =
    Boolean(viewerNextItem) ||
    (currentIndex >= 0 && currentIndex < items.length - 1);

  viewerPrev.disabled = !canGoPrevious;
  viewerNext.disabled = !canGoNext;
  viewerPrev.hidden = !canGoPrevious && !canGoNext;
  viewerNext.hidden = !canGoPrevious && !canGoNext;
}

async function loadViewerNeighbors(itemId) {
  try {
    const data = await fetchJson(
      `/api/library/neighbors/${encodeURIComponent(
        itemId
      )}?folder=${encodeURIComponent(stream.getState().filter)}`
    );

    if (!viewerItem || viewerItem.id !== itemId) {
      return;
    }

    viewerPrevItem = data?.previous || null;
    viewerNextItem = data?.next || null;
    viewerPosition = {
      index: typeof data?.index === 'number' ? data.index : -1,
      total: Number(data?.total) || 0,
    };

    updateViewerNavigation();
    preloadNeighbors();
  } catch {
  }
}

function openViewer(itemId) {
  const item =
    stream.getLoadedItem(itemId) ||
    items.find((entry) => entry.id === itemId) ||
    null;

  if (!item) {
    return;
  }

  stopHover();
  if (directFirst && window.chrome?.webview) {
    window.chrome.webview.postMessage('view:' + encodeURIComponent(stream.getState().filter) + ':' + item.id);
    return;
  }

  lastFocusedElement =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const shouldFocusClose =
    lastFocusedElement?.matches?.(':focus-visible') || false;

  flipDirection = 0;
  viewerItem = item;
  viewerPrevItem = null;
  viewerNextItem = null;
  viewerPosition = { index: -1, total: 0 };
  currentIndex = items.indexOf(item);

  viewer.classList.add('is-open');
  viewer.setAttribute('aria-hidden', 'false');
  document.body.classList.add('viewer-open');
  renderViewerItem();

  window.setTimeout(() => {
    if (shouldFocusClose) {
      viewerClose.focus({ preventScroll: true });
    } else {
      viewer.focus({ preventScroll: true });
    }
  }, 40);

  loadViewerNeighbors(item.id);
}

function closeViewer() {
  if (!isViewerOpen()) {
    return;
  }

  closeDetails({ restoreFocus: false, resumeVideo: false });
  stopVideo();
  stopLiveVideo();
  viewerRenderToken += 1;
  viewer.classList.remove('is-open');
  viewer.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('viewer-open');
  viewerMedia.replaceChildren();
  viewerSpinner.hidden = true;
  window.clearTimeout(previewTimer);
  preloadedNeighborImages.length = 0;
  currentIndex = -1;
  viewerItem = null;
  viewerPrevItem = null;
  viewerNextItem = null;
  viewerPosition = { index: -1, total: 0 };
  gesture = null;

  if (lastFocusedElement && document.contains(lastFocusedElement)) {
    lastFocusedElement.focus({ preventScroll: true });
  }

  lastFocusedElement = null;
}

function navigateViewer(direction) {
  if (!isViewerOpen()) {
    return;
  }

  const target = viewerStep(direction);

  if (!target) {
    return;
  }

  window.clearTimeout(previewTimer);
  flipDirection = direction;
  viewerItem = target;
  viewerPrevItem = null;
  viewerNextItem = null;
  viewerPosition = {
    index: viewerPosition.index >= 0 ? viewerPosition.index + direction : -1,
    total: viewerPosition.total,
  };
  currentIndex = items.indexOf(target);

  renderViewerItem();
  loadViewerNeighbors(target.id);
}

function trapViewerFocus(event) {
  const scope = detailsOpen ? detailsPanel : viewer;
  const focusable = [
    ...scope.querySelectorAll(
      'button:not([disabled]):not([hidden]), video[controls]'
    ),
  ].filter((element) => element.getClientRects().length > 0);

  if (!focusable.length) {
    return;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function blockStageClick() {
  suppressStageClick = true;
  window.setTimeout(() => {
    suppressStageClick = false;
  }, 420);
}

viewerClose.addEventListener('click', closeViewer);
viewerPrev.addEventListener('click', () => navigateViewer(-1));
viewerNext.addEventListener('click', () => navigateViewer(1));
viewerOpenOriginal.addEventListener('click', () => {
  const item = getCurrentItem();

  if (item) {
    openOriginal(item);
  }
});
viewerZoom.addEventListener('click', () => resetZoom({ animate: true }));
viewerLive.addEventListener('click', () => playLivePhoto());
viewerDetailsButton.addEventListener('click', () => {
  if (detailsOpen) {
    closeDetails();
  } else {
    openDetails();
  }
});
detailsClose.addEventListener('click', () => closeDetails());
detailsBackdrop.addEventListener('click', () => closeDetails());

viewerStage.addEventListener(
  'wheel',
  (event) => {
    const item = getCurrentItem();

    if (!isViewerOpen() || !item || item.type !== 'image') {
      return;
    }

    event.preventDefault();
    const delta = event.deltaMode === 1 ? event.deltaY * 18 : event.deltaY;
    const factor = Math.exp(-delta * 0.0015);
    zoomAt(scale * factor, event.clientX, event.clientY);
  },
  { passive: false }
);

viewerStage.addEventListener('dblclick', (event) => {
  const item = getCurrentItem();

  if (
    !item ||
    item.type !== 'image' ||
    !event.target.closest('.viewer-image')
  ) {
    return;
  }

  event.preventDefault();

  if (scale > 1.01) {
    resetZoom({ animate: true });
    return;
  }

  zoomAt(2.5, event.clientX, event.clientY);
});

viewerStage.addEventListener('pointerdown', (event) => {
  const item = getCurrentItem();

  if (!item || item.type !== 'image' || event.button !== 0) {
    return;
  }

  const startedOnImage = event.target.closest?.('.viewer-image');

  if (!startedOnImage && event.target !== viewerStage) {
    return;
  }

  const mode =
    scale > 1.01
      ? 'pan'
      : event.pointerType === 'mouse'
        ? 'none'
        : 'swipe';

  if (mode === 'none') {
    return;
  }

  gesture = {
    pointerId: event.pointerId,
    pointerType: event.pointerType,
    startX: event.clientX,
    startY: event.clientY,
    startPanX: panX,
    startPanY: panY,
    moved: false,
    mode,
  };

  if (viewerStage.setPointerCapture) {
    viewerStage.setPointerCapture(event.pointerId);
  }

  if (mode === 'pan') {
    viewerMedia.classList.add('is-dragging');
  }
});

viewerStage.addEventListener('pointermove', (event) => {
  if (!gesture || gesture.pointerId !== event.pointerId) {
    return;
  }

  const deltaX = event.clientX - gesture.startX;
  const deltaY = event.clientY - gesture.startY;

  if (Math.hypot(deltaX, deltaY) > 4) {
    gesture.moved = true;
  }

  if (gesture.mode === 'pan') {
    panX = gesture.startPanX + deltaX;
    panY = gesture.startPanY + deltaY;
    clampPan();
    applyTransform();
  }
});

function finishGesture(event) {
  if (!gesture || gesture.pointerId !== event.pointerId) {
    return;
  }

  const deltaX = event.clientX - gesture.startX;
  const deltaY = event.clientY - gesture.startY;
  const currentGesture = gesture;
  const cancelled = event.type === 'pointercancel';

  gesture = null;

  if (viewerStage.hasPointerCapture?.(event.pointerId)) {
    viewerStage.releasePointerCapture(event.pointerId);
  }

  viewerMedia.classList.remove('is-dragging');

  if (currentGesture.mode === 'pan') {
    clampPan();
    applyTransform();
  }

  if (
    !cancelled &&
    currentGesture.mode === 'swipe' &&
    currentGesture.moved &&
    Math.abs(deltaX) > 55 &&
    Math.abs(deltaX) > Math.abs(deltaY) * 1.2
  ) {
    blockStageClick();
    navigateViewer(deltaX > 0 ? -1 : 1);
  } else if (currentGesture.moved) {
    blockStageClick();
  }
}

viewerStage.addEventListener('pointerup', finishGesture);
viewerStage.addEventListener('pointercancel', finishGesture);

viewerStage.addEventListener('click', (event) => {
  if (suppressStageClick) {
    suppressStageClick = false;
    return;
  }

  if (event.target === viewerStage) {
    closeViewer();
  }
});

document.addEventListener('keydown', (event) => {
  if (!isViewerOpen()) {
    if (event.key === 'Escape' && activeFolder === 'unclassified' && !event.defaultPrevented &&
        !event.repeat && !document.documentElement.classList.contains('in-settings') &&
        !document.querySelector('dialog[open]') && !(event.target === controls.search && controls.search.value)) {
      event.preventDefault();
      setActiveFolder('unclassified');
    }
    return;
  }

  if (detailsOpen) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeDetails();
    } else if (event.key === 'Tab') {
      trapViewerFocus(event);
    }

    return;
  }

  if (event.key === 'Escape') {
    event.preventDefault();
    closeViewer();
    return;
  }

  if (videoElement && document.activeElement === videoElement) {
    return;
  }

  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    navigateViewer(-1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    navigateViewer(1);
  } else if (event.key === '0') {
    event.preventDefault();
    resetZoom({ animate: true });
  } else if (event.key === 'l' || event.key === 'L') {
    event.preventDefault();
    playLivePhoto();
  } else if (event.key === 'Tab') {
    trapViewerFocus(event);
  }
});

window.addEventListener('resize', () => {
  if (!isViewerOpen()) {
    return;
  }

  clampPan();
  applyTransform();
});

function renderScan(info) {
  const stopped = info.phase === 'canceled';
  const stopping = !stopped && scanBar.dataset.mode === 'stopping' &&
    String(info.revision) === scanBar.dataset.revision;
  const total = info.discovered;
  const filled = info.filled;
  scanBar.hidden = false;
  scanBar.dataset.revision = info.revision;
  scanBar.dataset.mode = stopped ? 'resume' : stopping ? 'stopping' : 'scan';
  const label = stopped ? '已停止扫描' : stopping ? '正在停止' : total ? '正在读取' : '正在扫描';
  if (scanText.textContent !== label) scanText.textContent = label;
  scanFolder.textContent = info.source?.name || '';
  scanFolder.title = info.source?.path || '';
  scanCount.textContent = total ? `${filled.toLocaleString()} / ${total.toLocaleString()}` : '';
  scanCount.title = `已读取 ${filled} 项，已发现 ${total} 项`;
  if (total || stopped) {
    scanFill.max = total || 1;
    scanFill.value = filled;
  } else {
    scanFill.removeAttribute('value');
  }
  scanCancelButton.disabled = stopping;
  scanCancelButton.textContent = stopped ? '继续扫描' : '停止扫描';
}

async function stopScanning() {
  if (scanBar.dataset.mode === 'resume') {
    await loadLibrary({ force: true });
    return;
  }
  const revision = streamState.revision;
  scanBar.dataset.mode = 'stopping';
  renderScan(streamState);
  try {
    const response = await fetch('/api/scan/cancel', { method: 'POST' });
    if (!response.ok || !(await response.json()).canceled) throw new Error();
  } catch {
    if (streamState.revision !== revision || !streamState.scanning) return;
    scanBar.dataset.mode = 'scan';
    renderScan(streamState);
    showToast('未能停止扫描，请重试');
  }
}

function setChoosingFolder(isChoosing) {
  chooseFolderButton.disabled = isChoosing;
  topbarFolderButton.disabled = isChoosing;
  chooseFolderButton.classList.toggle('is-busy', isChoosing);

  if (isChoosing) {
    chooseFolderButton.textContent = '正在选择…';
    return;
  }

  chooseFolderButton.textContent = streamState?.source?.isDefault
    ? '选择照片文件夹'
    : '更换文件夹';
}

async function chooseFolder() {
  if (isChoosingFolder || isLoading) {
    return;
  }

  isChoosingFolder = true;
  setChoosingFolder(true);
  showToast('请在系统窗口中选择照片文件夹');

  try {
    const response = await fetch('/api/folder/select', {
      method: 'POST',
      headers: { Accept: 'application/json' },
    });
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(data?.error || `打开文件夹选择窗口失败（${response.status}）`);
    }

    if (data.canceled) {
      showToast('没有更换照片文件夹');
      return;
    }

    updateSource(data.source);
    yearExpansion.clear();
    beforeUnclassified = null;
    activeFolder = 'all';
    gallery.dataset.state = 'loading';

    if (isViewerOpen()) {
      closeViewer();
    }

    const loaded = await loadLibrary({ resetFolder: true });

    if (loaded && streamState?.phase === 'ready') {
      showToast('照片文件夹已更新');
    }
  } catch (error) {
    console.error(error);
    showToast(error.message || '打开文件夹选择窗口失败');
  } finally {
    isChoosingFolder = false;
    setChoosingFolder(false);
  }
}

async function resolvePendingPhoto(id) {
  try {
    const data = await fetchJson(
      `/api/library/items-by-ids?ids=${encodeURIComponent(id)}`
    );
    const item = data?.items?.[0];

    if (!item) {
      showToast('没有找到这张照片');
      return;
    }

    stream.rememberItems([item]);
    openViewer(item.id);
  } catch {
    showToast('没有找到这张照片');
  }
}

async function loadLibrary({ force = false, resetFolder = false } = {}) {
  if (isLoading) {
    return false;
  }

  isLoading = true;

  refreshButton.disabled = true;
  refreshButton.classList.add('is-spinning');
  if (force || resetFolder) {
    scanBar.hidden = true;
    summary.textContent = '正在打开文件夹…';
  }

  try {
    if (resetFolder) {
      window.scrollTo({ top: 0 });
    }
    if (resetFolder) {
      category = 'all';
      controls.search.value = '';
      clearTimeout(searchTimer);
    }
    await stream.start({ force, filter: viewFilter() });

    if (pendingPhotoId) {
      const id = pendingPhotoId;
      pendingPhotoId = null;
      window.history.replaceState({}, '', window.location.pathname);

      if (stream.getLoadedItem(id)) {
        openViewer(id);
      } else {
        await resolvePendingPhoto(id);
      }
    }

    if (force && streamState?.phase === 'ready') {
      showToast('已重新扫描照片文件夹');
    }

    return true;
  } catch (error) {
    console.error(error);
    gallery.setAttribute('aria-busy', 'false');
    summary.textContent = '读取相册失败';
    showToast(error.message || '读取相册失败，请稍后重试');
    return false;
  } finally {
    isLoading = false;
    refreshButton.disabled = false;
    refreshButton.classList.remove('is-spinning');
  }
}

refreshButton.addEventListener('click', () => {
  loadLibrary({ force: true });
});

chooseFolderButton.addEventListener('click', chooseFolder);
topbarFolderButton.addEventListener('click', chooseFolder);
scanCancelButton.addEventListener('click', stopScanning);
loadDirectSetting();
syncDirectButton();
directButton?.addEventListener('click', () => {
  setDirectFirst(!directFirst);

  if (directFirst) {
    clearDirectVideoFailures();
    clearImageSourceVerdicts();
    showToast('已开启直出');
  } else {
    showToast('已切换到兼容预览');
  }
});
for (const button of openModeButtons) {
  button.addEventListener('click', () => {
    setOpenMode(button.dataset.openMode);
  });
}
folderSelect.addEventListener('change', () => {
  setActiveFolder(folderSelect.value);
});

const controls = {
  title: document.querySelector('#pageTitle'),
  search: document.querySelector('#query'),
  sort: document.querySelector('#order'),
  fold: document.querySelector('#fold'),
  size: document.querySelector('#size'),
  panels: document.querySelectorAll('[data-kind]'),
};
let category = 'all';
let descending = localStorage.getItem('lumera.order') === 'desc';
let searchTimer;

function viewFilter() {
  const query = controls.search.value.trim();
  if (category === 'all' && !descending && !query) return activeFolder;
  return [activeFolder, category, descending ? 'desc' : 'asc', query].join('|');
}

function paintNavigation() {
  for (const button of controls.panels) {
    const current = button.dataset.kind === category;
    button.setAttribute('aria-pressed', current && activeFolder === 'all');
    if (current) controls.title.textContent = activeFolder !== 'all'
      ? '未分类' : button.title;
  }
  controls.sort.setAttribute('aria-pressed', descending);
}

function updateView() {
  clearTimeout(searchTimer);
  stopHover();
  updateFolderSelection();
  window.scrollTo(0, 0);
  return stream.setFilter(viewFilter()).catch(() => showToast('无法读取图库'));
}

function browse(kind) {
  beforeUnclassified = null;
  activeFolder = 'all';
  category = kind;
  controls.search.value = '';
  updateView();
}

function installGalleryTools() {
  for (const button of controls.panels) {
    button.onclick = () => browse(button.dataset.kind);
  }
  controls.search.oninput = event => {
    clearTimeout(searchTimer);
    if (!event.isComposing) searchTimer = setTimeout(updateView, 200);
  };
  controls.search.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) updateView();
  };
  controls.sort.onclick = () => {
    descending = !descending;
    localStorage.setItem('lumera.order', descending ? 'desc' : 'asc');
    updateView();
  };
  function setFolded(value) {
    document.documentElement.classList.toggle('folded', value);
    controls.fold.setAttribute('aria-expanded', !value);
  }
  setFolded(localStorage.getItem('lumera.folded') === 'true');
  controls.fold.onclick = () => {
    const value = !document.documentElement.classList.contains('folded');
    localStorage.setItem('lumera.folded', String(value));
    setFolded(value);
  };
  const slider = controls.size;
  slider.value = localStorage.getItem('lumera.size') || '165';
  let layout = localStorage.getItem('lumera.layout') === 'justified' ? 'justified' : 'square';
  function updateLayout() {
    stopHover();
    for (const name of ['square','justified']) {
      document.getElementById(name).setAttribute('aria-pressed',name === layout);
    }
    slider.style.setProperty('--fill', (slider.value - slider.min) / (slider.max - slider.min) * 100 + '%');
    localStorage.setItem('lumera.layout', layout);
    localStorage.setItem('lumera.size', slider.value);
    stream.setLayout(layout, Number(slider.value));
  }
  for (const name of ['square', 'justified']) {
    document.getElementById(name).onclick = () => { layout = name; updateLayout(); };
  }
  slider.oninput = updateLayout;
  document.querySelector('#smaller').onclick = () => { slider.stepDown(3); updateLayout(); };
  document.querySelector('#larger').onclick = () => { slider.stepUp(3); updateLayout(); };
  updateLayout();
  paintNavigation();
}

function addFavorite(card, item) {
  const star = document.createElement('span');
  star.className = 'favorite';
  star.setAttribute('role','button');
  star.tabIndex = 0;
  star.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-heart"/></svg>';
  function paint() {
    star.title = item.favorite ? '取消收藏' : '收藏';
    star.setAttribute('aria-label', star.title);
    star.setAttribute('aria-pressed', Boolean(item.favorite));
  }
  paint();
  star.onkeydown = event => {
    if (['Enter',' '].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      star.click();
    }
  };
  star.onclick = async event => {
    event.stopPropagation();
    if (star.dataset.busy) return;
    star.dataset.busy = '1';
    try {
      const enabled = !item.favorite;
      const response = await fetch('/api/library/favorite', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id:item.id, enabled }),
      });
      if (!response.ok) throw Error();
      item.favorite = enabled;
      paint();
      if (category === 'favorites') await stream.start({filter: viewFilter()});
    } catch { showToast('收藏保存失败'); }
    finally { delete star.dataset.busy; }
  };
  card.paintFavorite = enabled => { item.favorite = enabled; paint(); };
  card.append(star);
}

window.chrome?.webview?.addEventListener('message', async event => {
  if (typeof event.data !== 'string' || !event.data.startsWith('favorite:')) return;
  const [,id,value] = event.data.split(':');
  const item = stream.getLoadedItem(id);
  if (item) item.favorite = value === '1';
  for (const card of gallery.querySelectorAll('[data-stream-index]')) {
    if (stream.getState().items[card.dataset.streamIndex]?.id === id) card.paintFavorite?.(value === '1');
  }
  if (category === 'favorites') {
    const top = window.scrollY;
    await stream.start({ filter: viewFilter() });
    window.scrollTo(0, top);
  }
});

const dateRail = window.installDateRail(stream, stopHover);
installGalleryTools();
loadLibrary();
