import { buildSiteDeepLink } from '../telegram/deepLink.js';

const COLUMNS = 2;
const ROWS_PER_PAGE = 4;
const QR_SIZE_PT = 118;
const PAGE_MARGIN_PT = 24;

function stickerCell(site, botUsername) {
  return {
    // Tight enough that four rows of two-language stickers fit on an A4 page.
    margin: [6, 4, 6, 4],
    stack: [
      { text: 'Алаң жағдайы · Состояние площадки', bold: true, fontSize: 11, alignment: 'center' },
      {
        qr: buildSiteDeepLink(botUsername, site.id),
        fit: QR_SIZE_PT,
        alignment: 'center',
        margin: [0, 3, 0, 3],
      },
      {
        text: 'Телефон камерасын бағыттаңыз, жағдайын таңдап, фотоны Telegram-ға жіберіңіз',
        fontSize: 7.5,
        alignment: 'center',
      },
      {
        text: 'Наведите камеру телефона, выберите состояние и пришлите фото в Telegram',
        fontSize: 7.5,
        alignment: 'center',
      },
      { text: site.address, bold: true, fontSize: 9, alignment: 'center', margin: [0, 3, 0, 0] },
      { text: site.code, fontSize: 8, color: '#64748b', alignment: 'center' },
    ],
  };
}

/** pdfmake document: A4 pages of cut-out stickers, one per site. */
export function buildStickerDocument(sites, botUsername) {
  const rows = [];
  for (let index = 0; index < sites.length; index += COLUMNS) {
    const row = sites.slice(index, index + COLUMNS).map((site) => stickerCell(site, botUsername));
    while (row.length < COLUMNS) row.push({ text: '', border: [false, false, false, false] });
    rows.push(row);
  }

  const pages = [];
  for (let index = 0; index < rows.length; index += ROWS_PER_PAGE) {
    pages.push({
      table: {
        widths: Array(COLUMNS).fill('*'),
        dontBreakRows: true,
        body: rows.slice(index, index + ROWS_PER_PAGE),
      },
      ...(index + ROWS_PER_PAGE < rows.length ? { pageBreak: 'after' } : {}),
    });
  }

  return {
    pageSize: 'A4',
    pageMargins: [PAGE_MARGIN_PT, PAGE_MARGIN_PT, PAGE_MARGIN_PT, PAGE_MARGIN_PT],
    content: pages,
    defaultStyle: { font: 'Roboto' },
  };
}
