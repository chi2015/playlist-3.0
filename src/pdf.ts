import pdfMake from 'pdfmake/build/pdfmake';
import * as pdfFonts from 'pdfmake/build/vfs_fonts';

type FontsModule = { pdfMake?: { vfs?: unknown }; vfs?: unknown };

// vfs_fonts.js is a plain script that assigns `this.pdfMake.vfs`. The dev server
// exposes that as a module export, but in the production build `this` becomes
// `globalThis` and the module exports nothing, so check both places.
const fonts = pdfFonts as FontsModule & { default?: FontsModule };
(pdfMake as { vfs?: unknown }).vfs =
  fonts.pdfMake?.vfs ??
  fonts.vfs ??
  fonts.default?.pdfMake?.vfs ??
  fonts.default?.vfs ??
  (globalThis as FontsModule).pdfMake?.vfs;

import { htmlDecode } from './utils';
import type { Item, Mode } from './types';

export function downloadPDF(actualDate: string, list: Item[]): void {
  const buckets: Record<number, Array<{ text: string; fontSize: number }>> = {
    47: [],
    28: [],
    23: [],
  };

  list.forEach((plItem) => {
    if (buckets[plItem.score]) {
      buckets[plItem.score].push({
        text: `${htmlDecode(plItem.artist)} - ${htmlDecode(plItem.title)}`,
        fontSize: 16,
      });
    }
  });

  const docDefinition = {
    header: `Playlist Date: ${actualDate}`,
    content: [
      { text: 'A-List', fontSize: 13, bold: true, style: 'header', marginTop: 10 },
      ...buckets[47],
      { text: 'B-List', fontSize: 13, bold: true, style: 'header', marginTop: 30 },
      ...buckets[28],
      { text: 'C-List', fontSize: 13, bold: true, style: 'header', marginTop: 30 },
      ...buckets[23],
    ],
  };

  openPDF(docDefinition);
}

// Top 100 songs / Top 10 artists of a year, with the same columns as on screen.
// The first `hidden` positions (not yet revealed by the countdown) are left out.
export function downloadTopPDF(
  mode: Exclude<Mode, 'main'>,
  year: number,
  list: Item[],
  hidden = 0,
): void {
  const isArtists = mode === 'top10artists';
  const heading = isArtists ? 'Top 10 Artists' : 'Top 100';
  const right = (value: string | number | undefined, bold = false) => ({
    text: String(value ?? ''),
    alignment: 'right',
    bold,
  });

  const headerRow = [
    right('#', true),
    { text: isArtists ? 'Artist' : 'Song', bold: true },
    right('Total', true),
    ...(isArtists ? [right('Songs', true)] : []),
  ];

  const rows = list.slice(hidden).map((item, index) => [
    right(hidden + index + 1),
    [item.artist, item.title].filter(Boolean).map(htmlDecode).join(' - '),
    right(isArtists ? item.artist_total : item.total),
    ...(isArtists ? [right(item.songs)] : []),
  ]);

  openPDF({
    content: [
      { text: `${heading} ${year}`, fontSize: 18, bold: true, margin: [0, 0, 0, 10] },
      {
        table: {
          headerRows: 1,
          widths: ['auto', '*', 'auto', ...(isArtists ? ['auto'] : [])],
          body: [headerRow, ...rows],
        },
        layout: 'lightHorizontalLines',
      },
    ],
  });
}

function openPDF(docDefinition: unknown): void {
  (pdfMake as { createPdf: (def: unknown) => { open: () => void } })
    .createPdf(docDefinition)
    .open();
}
