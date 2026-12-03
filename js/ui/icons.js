// icons.js — ツールバー用の簡易 SVG アイコン（絵文字は使わない）
// 24x24 の線画。色は currentColor（ボタンの文字色に追従）。

const S = 'viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

export const ICONS = {
  select: `<svg ${S}><path d="M6 3v16l4.2-4 2.6 6 2.4-1-2.6-6 5.8-.5z" fill="currentColor"/></svg>`,
  direct: `<svg ${S}><path d="M6 3v16l4.2-4 2.6 6 2.4-1-2.6-6 5.8-.5z"/></svg>`,
  pen: `<svg ${S}><path d="M12 2.5l5 9.5-5 7-5-7z"/><path d="M12 19v2.5"/><circle cx="12" cy="11" r="1.4"/></svg>`,
  text: `<svg ${S}><path d="M5 5.5h14M12 5.5v13.5M9 19h6"/></svg>`,
  addanchor: `<svg ${S}><path d="M2.5 19C7 19 8 10.5 13 10.5S17 14 21.5 14"/><rect x="9" y="11.2" width="4" height="4" fill="currentColor" stroke="none" transform="rotate(0)"/><path d="M18 2.5v6M15 5.5h6"/></svg>`,
  delanchor: `<svg ${S}><path d="M2.5 19C7 19 8 10.5 13 10.5S17 14 21.5 14"/><rect x="9" y="11.2" width="4" height="4" fill="currentColor" stroke="none"/><path d="M15 5.5h6"/></svg>`,
  ends: `<svg ${S}><path d="M3 15.5C8 15.5 9 8.5 14 8.5"/><circle cx="3.5" cy="15.5" r="2" fill="#fff"/><circle cx="14.5" cy="8.5" r="2" fill="currentColor"/><path d="M17.5 8.5h4" stroke-dasharray="1.5 2"/></svg>`,
  extend: `<svg ${S}><path d="M3 12h10"/><circle cx="13" cy="12" r="1.8" fill="currentColor" stroke="none"/><path d="M16 12h5M18.5 9.5L21 12l-2.5 2.5"/></svg>`,
  join: `<svg ${S}><path d="M2.5 12h6M15.5 12h6"/><circle cx="9" cy="12" r="1.8" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.8" fill="currentColor" stroke="none"/><path d="M10.8 12h2.4"/></svg>`,
  fillet: `<svg ${S}><path d="M4 3.5V13a7.5 7.5 0 0 0 7.5 7.5H21"/><path d="M4 3.5V21M4 21h17" stroke-width="1" stroke-dasharray="1.5 2.5" opacity=".6"/></svg>`,
  undo: `<svg ${S}><path d="M7 6L3 10l4 4"/><path d="M3 10h11a5 5 0 0 1 0 10H9"/></svg>`,
  redo: `<svg ${S}><path d="M17 6l4 4-4 4"/><path d="M21 10H10a5 5 0 0 0 0 10h5"/></svg>`,
  fit: `<svg ${S}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>`,
  zoomIn: `<svg ${S}><path d="M12 5v14M5 12h14"/></svg>`,
  zoomOut: `<svg ${S}><path d="M5 12h14"/></svg>`,
  // アクションバー・選択メニュー用
  more: `<svg ${S}><circle cx="5.5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.6" fill="currentColor" stroke="none"/></svg>`,
  flipH: `<svg ${S}><path d="M12 3v18" stroke-dasharray="2 2.5"/><path d="M9 7L3.5 17H9z"/><path d="M15 7l5.5 10H15z" fill="currentColor"/></svg>`,
  flipV: `<svg ${S}><path d="M3 12h18" stroke-dasharray="2 2.5"/><path d="M7 9L17 3.5V9z"/><path d="M7 15l10 5.5V15z" fill="currentColor"/></svg>`,
  finish: `<svg ${S}><path d="M4.5 12.5l5 5 10-11"/></svg>`,
  loop: `<svg ${S}><path d="M18.5 8.5A7.5 7.5 0 1 0 19.5 13"/><path d="M19 3.5v5h-5"/></svg>`,
  convert: `<svg ${S}><path d="M4 18V8h6"/><path d="M10 8c5 0 10 3 10 10" /><rect x="2.8" y="16.8" width="2.4" height="2.4" fill="currentColor" stroke="none"/></svg>`,
  unlink: `<svg ${S}><path d="M10 14a4 4 0 0 1 0-5.6l2.4-2.4a4 4 0 0 1 5.6 5.6l-1 1"/><path d="M14 10a4 4 0 0 1 0 5.6L11.6 18A4 4 0 0 1 6 12.4l1-1"/><path d="M4 4l16 16" stroke-width="1.4"/></svg>`,
  delpoint: `<svg ${S}><rect x="9.5" y="9.5" width="5" height="5" fill="currentColor" stroke="none"/><path d="M3 20c4-1 5-6 9-6s5 3 9 3" opacity=".6"/><path d="M15 4l5 5M20 4l-5 5"/></svg>`,
  cancel: `<svg ${S}><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  copy: `<svg ${S}><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>`,
  trash: `<svg ${S}><path d="M4 7h16M10 4h4M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>`,
};
