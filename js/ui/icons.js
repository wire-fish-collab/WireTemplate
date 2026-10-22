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
  fillet: `<svg ${S}><path d="M4 3.5V13a7.5 7.5 0 0 0 7.5 7.5H21"/><path d="M4 3.5V21M4 21h17" stroke-width="1" stroke-dasharray="1.5 2.5" opacity=".6"/></svg>`,
  undo: `<svg ${S}><path d="M7 6L3 10l4 4"/><path d="M3 10h11a5 5 0 0 1 0 10H9"/></svg>`,
  redo: `<svg ${S}><path d="M17 6l4 4-4 4"/><path d="M21 10H10a5 5 0 0 0 0 10h5"/></svg>`,
  fit: `<svg ${S}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>`,
  zoomIn: `<svg ${S}><path d="M12 5v14M5 12h14"/></svg>`,
  zoomOut: `<svg ${S}><path d="M5 12h14"/></svg>`,
};
