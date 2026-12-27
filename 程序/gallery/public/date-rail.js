'use strict';

function formatVisibleDates({first, last}) {
  const [y, m, d] = first.split('-').map(Number);
  const [year, month, day] = last.split('-').map(Number);
  const start = y + '年' + m + '月' + d + '日';
  if (first === last) return start;
  const end = (y !== year ? year + '年' : '') +
    (y !== year || m !== month ? month + '月' : '') + day + '日';
  return start + ' – ' + end;
}

window.installDateRail = function installDateRail(stream, stopHover) {
  const rail = document.getElementById('dateRail');
  const thumb = rail.querySelector('.date-thumb');
  const bubble = rail.querySelector('.date-bubble');
  let pointer = null, grab = 0, frame = 0, hideTimer;
  let maxScroll = 0, travel = 0, height = 0;

  function updateDates(dates) {
    if (pointer === null) return;
    bubble.textContent = dates ? formatVisibleDates(dates) : '';
    rail.classList.toggle('show-dates', !!dates);
  }

  function position() {
    frame = 0;
    if (!maxScroll) return;
    const y = travel * Math.max(0, Math.min(1, window.scrollY / maxScroll));
    thumb.style.transform = 'translateY(' + y + 'px)';
    if (pointer !== null) bubble.style.top = (y + height / 2) + 'px';
  }

  function measure() {
    const root = document.documentElement;
    maxScroll = Math.max(0, root.scrollHeight - root.clientHeight);
    rail.hidden = !maxScroll;
    if (!maxScroll) return;
    const span = rail.clientHeight;
    height = Math.min(span, Math.max(40, span * span / (span + maxScroll)));
    travel = span - height;
    thumb.style.height = height + 'px';
    position();
  }

  function move(event) {
    if (pointer !== event.pointerId || !travel) return;
    const y = event.clientY - rail.getBoundingClientRect().top - grab;
    window.scrollTo({top:maxScroll * Math.min(1, Math.max(0, y / travel)), behavior:'instant'});
    position();
  }

  function finish(event) {
    if (pointer === null || (event.pointerId != null && event.pointerId !== pointer)) return;
    pointer = null;
    rail.classList.remove('dragging');
    hideTimer = setTimeout(() => rail.classList.remove('show-dates'), 320);
  }

  rail.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointer !== null) return;
    measure();
    if (!travel) return;
    event.preventDefault();
    clearTimeout(hideTimer);
    stopHover();
    pointer = event.pointerId;
    rail.setPointerCapture(pointer);
    grab = event.target === thumb ? event.clientY - thumb.getBoundingClientRect().top : height / 2;
    rail.classList.add('dragging');
    move(event);
    updateDates(stream.visibleDates());
  });
  rail.addEventListener('pointermove', move);
  rail.addEventListener('lostpointercapture', finish);
  rail.addEventListener('pointercancel', finish);
  rail.addEventListener('pointerup', finish);
  window.addEventListener('blur', finish);
  window.addEventListener('scroll', () => {
    if (!frame) frame = requestAnimationFrame(position);
  }, {passive:true});
  window.addEventListener('resize', measure);
  const observer = new ResizeObserver(measure);
  observer.observe(document.body);
  observer.observe(document.querySelector('#gallery'));
  document.documentElement.classList.add('has-date-rail');
  measure();
  return {updateDates};
};
