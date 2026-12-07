export interface ReportColumn<T> {
  header: string;
  widthWeight?: number;
  align?: 'left' | 'right';
  value: (row: T) => string | number | null | undefined;
}

const FORMULA_TRIGGER_RE = /^[\s]*[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR)
 * and applies RFC-4180 CSV quoting.
 */
export function sanitizeCsvCell(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  let str = String(raw).replace(/\r\n/g, ' ').replace(/[\r\n]/g, ' ');
  if (FORMULA_TRIGGER_RE.test(str)) {
    str = `'${str}`;
  }
  if (str.includes('"') || str.includes(',') || str.includes(' ')) {
    // Only quote if needed by comma/quote/leading-trailing whitespace
    if (str.includes('"') || str.includes(',') || str.startsWith(' ') || str.endsWith(' ')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
  }
  return str;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadCsvReport<T>(
  filename: string,
  columns: ReportColumn<T>[],
  rows: T[]
) {
  const headerLine = columns.map((c) => sanitizeCsvCell(c.header)).join(',');
  const dataLines = rows.map((row) =>
    columns.map((col) => sanitizeCsvCell(col.value(row))).join(',')
  );
  const csvContent = `\uFEFF${[headerLine, ...dataLines].join('\r\n')}\r\n`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const safeName = filename.toLowerCase().endsWith('.csv') ? filename : `${filename}.csv`;
  triggerBlobDownload(blob, safeName);
}

// ---------------------------------------------------------------------------
// Pure-TypeScript Multi-Page PDF 1.4 Tabular Generator (A4 Landscape)
// ---------------------------------------------------------------------------

function toPdfAscii(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return '-';
  return String(raw)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E]/g, (ch) => {
      if (ch === '·' || ch === '•') return '-';
      if (ch === '—' || ch === '–') return '-';
      if (ch === '₹') return 'INR ';
      return ' ';
    })
    .trim();
}

function escapePdfString(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function truncateToChars(text: string, maxChars: number): string {
  if (maxChars <= 2) return text.slice(0, Math.max(1, maxChars));
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 2)}..`;
}

export function downloadPdfReport<T>(params: {
  filename: string;
  title: string;
  subtitle: string;
  summaryLines: string[];
  columns: ReportColumn<T>[];
  rows: T[];
}) {
  // A4 Landscape: 842 x 595 pt
  const PAGE_W = 842;
  const PAGE_H = 595;
  const MARGIN_X = 34;
  const CONTENT_W = PAGE_W - MARGIN_X * 2; // 774 pt
  const TABLE_ROW_H = 18;
  const HEADER_BLOCK_TOP = PAGE_H - 36;

  const totalWeight = params.columns.reduce((sum, c) => sum + (c.widthWeight ?? 1), 0);
  const colWidths = params.columns.map(
    (c) => ((c.widthWeight ?? 1) / Math.max(1, totalWeight)) * CONTENT_W
  );

  // Split rows across pages cleanly
  const firstPageRowsTop = HEADER_BLOCK_TOP - 84;
  const nextPageRowsTop = HEADER_BLOCK_TOP - 44;
  const footerBaseline = 28;
  const minRowY = footerBaseline + 22;

  const firstPageMaxRows = Math.max(8, Math.floor((firstPageRowsTop - 22 - minRowY) / TABLE_ROW_H));
  const nextPageMaxRows = Math.max(10, Math.floor((nextPageRowsTop - 22 - minRowY) / TABLE_ROW_H));

  const pageChunks: T[][] = [];
  if (params.rows.length === 0) {
    pageChunks.push([]);
  } else {
    let cursor = 0;
    pageChunks.push(params.rows.slice(0, firstPageMaxRows));
    cursor = firstPageMaxRows;
    while (cursor < params.rows.length) {
      pageChunks.push(params.rows.slice(cursor, cursor + nextPageMaxRows));
      cursor += nextPageMaxRows;
    }
  }

  const totalPages = pageChunks.length;
  const generatedIst = new Date().toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const contentStreams: string[] = pageChunks.map((chunk, pageIndex) => {
    const cmds: string[] = [];
    const isFirstPage = pageIndex === 0;

    // Header
    cmds.push('0.06 0.09 0.16 rg');
    cmds.push(`BT /F2 14 Tf ${MARGIN_X} ${HEADER_BLOCK_TOP} Td (${escapePdfString(toPdfAscii(params.title))}) Tj ET`);

    cmds.push('0.35 0.42 0.51 rg');
    cmds.push(
      `BT /F1 9 Tf ${MARGIN_X} ${HEADER_BLOCK_TOP - 16} Td (${escapePdfString(
        toPdfAscii(params.subtitle)
      )}) Tj ET`
    );

    if (isFirstPage && params.summaryLines.length > 0) {
      let summaryY = HEADER_BLOCK_TOP - 34;
      cmds.push('0.12 0.16 0.23 rg');
      for (const line of params.summaryLines.slice(0, 2)) {
        cmds.push(
          `BT /F1 8.5 Tf ${MARGIN_X} ${summaryY} Td (${escapePdfString(toPdfAscii(line))}) Tj ET`
        );
        summaryY -= 13;
      }
    }

    const tableHeaderY = isFirstPage ? firstPageRowsTop : nextPageRowsTop;

    // Table header bar
    cmds.push('0.94 0.96 0.98 rg');
    cmds.push(`${MARGIN_X} ${tableHeaderY - 5} ${CONTENT_W} 18 re f`);
    cmds.push('0.80 0.84 0.89 RG 0.6 w');
    cmds.push(`${MARGIN_X} ${tableHeaderY - 5} m ${MARGIN_X + CONTENT_W} ${tableHeaderY - 5} l S`);

    let colX = MARGIN_X + 4;
    cmds.push('0.06 0.09 0.16 rg');
    params.columns.forEach((col, i) => {
      const colW = colWidths[i];
      const maxChars = Math.max(4, Math.floor((colW - 8) / 4.7));
      const label = truncateToChars(toPdfAscii(col.header), maxChars);
      cmds.push(`BT /F2 8 Tf ${colX.toFixed(1)} ${tableHeaderY + 1} Td (${escapePdfString(label)}) Tj ET`);
      colX += colW;
    });

    // Rows
    let rowY = tableHeaderY - TABLE_ROW_H - 3;
    if (chunk.length === 0) {
      cmds.push('0.40 0.45 0.53 rg');
      cmds.push(
        `BT /F1 9 Tf ${MARGIN_X + 4} ${rowY} Td (No matching records for the selected filters.) Tj ET`
      );
    } else {
      chunk.forEach((row, rowIdx) => {
        if (rowIdx % 2 === 1) {
          cmds.push('0.98 0.99 1.0 rg');
          cmds.push(`${MARGIN_X} ${rowY - 5} ${CONTENT_W} ${TABLE_ROW_H} re f`);
        }

        let cellX = MARGIN_X + 4;
        cmds.push('0.12 0.16 0.23 rg');
        params.columns.forEach((col, colIdx) => {
          const colW = colWidths[colIdx];
          const maxChars = Math.max(4, Math.floor((colW - 8) / 4.5));
          const text = truncateToChars(toPdfAscii(col.value(row)), maxChars);
          cmds.push(
            `BT /F1 8 Tf ${cellX.toFixed(1)} ${rowY + 1} Td (${escapePdfString(text)}) Tj ET`
          );
          cellX += colW;
        });

        cmds.push('0.90 0.93 0.96 RG 0.4 w');
        cmds.push(`${MARGIN_X} ${rowY - 5} m ${MARGIN_X + CONTENT_W} ${rowY - 5} l S`);
        rowY -= TABLE_ROW_H;
      });
    }

    // Footer
    cmds.push('0.40 0.45 0.53 rg');
    cmds.push(
      `BT /F1 8 Tf ${MARGIN_X} ${footerBaseline} Td (HydUni Bus Operations · Generated ${escapePdfString(
        generatedIst
      )} IST) Tj ET`
    );
    cmds.push(
      `BT /F1 8 Tf ${PAGE_W - MARGIN_X - 65} ${footerBaseline} Td (Page ${pageIndex + 1} of ${totalPages}) Tj ET`
    );

    return cmds.join('\n');
  });

  // Assemble valid PDF 1.4 object graph
  // 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold,
  // 5..(5 + N*2 - 1): Page + Content stream pairs
  const encoder = new TextEncoder();
  const objects: string[] = [];

  const firstPageObjId = 5;
  const pageObjIds = contentStreams.map((_, idx) => firstPageObjId + idx * 2);

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${totalPages} >>\nendobj\n`
  );
  objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);
  objects.push(`4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`);

  contentStreams.forEach((stream, idx) => {
    const pageId = firstPageObjId + idx * 2;
    const contentId = pageId + 1;
    const streamBytesLen = encoder.encode(stream).length;
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${streamBytesLen} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  });

  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let byteOffset = 0;

  const pushStr = (s: string) => {
    const bytes = encoder.encode(s);
    chunks.push(bytes);
    byteOffset += bytes.length;
  };

  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  for (const objStr of objects) {
    offsets.push(byteOffset);
    pushStr(objStr);
  }

  const xrefStart = byteOffset;
  pushStr(`xref\n0 ${objects.length + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i <= objects.length; i += 1) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  );

  const blob = new Blob(chunks as BlobPart[], { type: 'application/pdf' });
  const safeName = params.filename.toLowerCase().endsWith('.pdf')
    ? params.filename
    : `${params.filename}.pdf`;
  triggerBlobDownload(blob, safeName);
}
