// popmenu.js — 小さなポップアップメニュー（選択まわりの「…」メニューと、右パネルの「配置」で共用）
//
// openPopMenu(anchorEl, items): anchorEl の近くにメニューを開く。同時に開けるのは 1 つだけ。
//   items: [{ label, action(), disabled?, reason? }]
//     disabled の項目は灰色にして reason（使えない理由）を添え、押しても何も起きない（メニューも閉じない）。
// 位置は body 直下の position: fixed。パネル（下のシートを含む）の overflow に切られず、画面内に収める。
// 閉じるとき: 項目を選んだあと / メニューの外を押したとき / Esc / 画面の大きさが変わったとき。
// 同じ anchorEl をもう一度押すと閉じる（トグル）。

let cur = null;   // { el, anchor, off() }

// anchor を渡すと、そのアンカーから開いたメニューだけを閉じる（別のメニューは触らない）
export function closePopMenu(anchor) {
  if (!cur || (anchor && cur.anchor !== anchor)) return;
  const c = cur;
  cur = null;
  c.off();
  c.el.remove();
  if (c.anchor) c.anchor.setAttribute('aria-expanded', 'false');
}

export function isPopMenuOpen() { return !!cur; }

// side: 'below'（既定）| 'above'。入りきらないときは反対側へ。align: 'start'（アンカーの左端に揃える）| 'end'（右端）
export function openPopMenu(anchor, items, { align = 'start' } = {}) {
  const same = cur && cur.anchor === anchor;
  closePopMenu();
  if (same) return null;

  const el = document.createElement('div');
  el.className = 'popmenu';
  el.setAttribute('role', 'menu');
  for (const it of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    const lab = document.createElement('span');
    lab.textContent = it.label;
    b.appendChild(lab);
    if (it.disabled) {
      b.className = 'dis';
      b.setAttribute('aria-disabled', 'true');
      if (it.reason) {
        const why = document.createElement('span');
        why.className = 'why';
        why.textContent = it.reason;
        b.appendChild(why);
      }
      b.addEventListener('click', (e) => e.stopPropagation());
    } else {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        closePopMenu();
        it.action();
      });
    }
    el.appendChild(b);
  }
  document.body.appendChild(el);

  // 位置: アンカーの下（入らなければ上）。左右は画面内に収める
  const r = anchor.getBoundingClientRect();
  const mw = el.offsetWidth, mh = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight, gap = 4;
  let x = align === 'end' ? r.right - mw : r.left;
  let y = r.bottom + gap;
  if (y + mh > vh - 4 && r.top - gap - mh >= 4) y = r.top - gap - mh;
  x = Math.max(4, Math.min(x, vw - mw - 4));
  y = Math.max(4, Math.min(y, vh - mh - 4));
  el.style.left = x + 'px';
  el.style.top = y + 'px';

  const onDown = (e) => { if (!el.contains(e.target) && !(anchor && anchor.contains(e.target))) closePopMenu(); };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); closePopMenu(); }
  };
  const onResize = () => closePopMenu();
  document.addEventListener('pointerdown', onDown, true);
  window.addEventListener('keydown', onKey, true);   // 先に受けて、Esc で選択まで解除されないようにする
  window.addEventListener('resize', onResize);
  cur = {
    el, anchor,
    off() {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
    },
  };
  if (anchor) anchor.setAttribute('aria-expanded', 'true');
  return el;
}
