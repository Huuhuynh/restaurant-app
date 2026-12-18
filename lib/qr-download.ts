import { getStoreSettings, THEME_PALETTES } from "@/lib/store-settings";
import type { Table } from "@/types";

function sanitizeFilePart(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function qrFileName(table: Pick<Table, "tableNumber" | "tableName">) {
  const num = sanitizeFilePart(table.tableNumber) || "ban";
  const name = sanitizeFilePart(table.tableName);
  return name && name.toLowerCase() !== `ban-${num.toLowerCase()}`
    ? `QR-Ban-${num}-${name}.png`
    : `QR-Ban-${num}.png`;
}

export async function renderTableQrPngBlob(table: Pick<Table, "id" | "tableNumber" | "tableName">): Promise<Blob> {
  const svg = document.getElementById(`table-qr-${table.id}`);
  if (!svg || !(svg instanceof SVGSVGElement)) {
    throw new Error(`Không tìm thấy mã QR của Bàn ${table.tableNumber}`);
  }

  const serializer = new XMLSerializer();
  const cloned = svg.cloneNode(true) as SVGSVGElement;
  cloned.setAttribute("width", "480");
  cloned.setAttribute("height", "480");
  const svgString = serializer.serializeToString(cloned);
  const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await loadImage(svgUrl);
    const width = 720;
    const height = 920;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Trình duyệt không hỗ trợ xuất ảnh.");

    const store = getStoreSettings();
    const palette = THEME_PALETTES[store.theme];

    // Background
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, width, height);

    // Outer subtle border
    ctx.strokeStyle = palette.accentHex;
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, width - 8, height - 8);

    // Brand header bar
    ctx.fillStyle = palette.accentHex;
    ctx.fillRect(8, 8, width - 16, 132);

    ctx.fillStyle = palette.previewHex;
    ctx.textAlign = "center";
    ctx.font = "800 36px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    ctx.fillText(store.name.toUpperCase(), width / 2, store.subtitle ? 72 : 88);

    if (store.subtitle) {
      ctx.fillStyle = "#374151";
      ctx.font = "700 22px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      ctx.fillText(store.subtitle, width / 2, 112);
    }

    // Table number & name
    ctx.fillStyle = "#111827";
    ctx.font = "800 54px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    ctx.fillText(`BÀN ${table.tableNumber}`, width / 2, 218);

    if (table.tableName && table.tableName.trim().toLowerCase() !== `bàn ${table.tableNumber}`.toLowerCase()) {
      ctx.fillStyle = "#6B7280";
      ctx.font = "600 26px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      ctx.fillText(table.tableName.trim(), width / 2, 260);
    }

    // QR frame
    const qrSize = 460;
    const qrX = (width - qrSize) / 2;
    const qrY = 290;
    ctx.fillStyle = "#FFFFFF";
    ctx.strokeStyle = "#E5E7EB";
    ctx.lineWidth = 3;
    roundRect(ctx, qrX - 18, qrY - 18, qrSize + 36, qrSize + 36, 24);
    ctx.fill();
    ctx.stroke();

    ctx.drawImage(img, qrX, qrY, qrSize, qrSize);

    // Footer instruction
    ctx.fillStyle = palette.previewHex;
    ctx.font = "700 24px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    ctx.fillText("Quét mã QR để xem thực đơn & đặt món", width / 2, 822);

    if (store.features.bilingualJa) {
      ctx.fillStyle = "#6B7280";
      ctx.font = "500 19px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      ctx.fillText("QRコードをスキャンしてご注文ください", width / 2, 860);
    }

    const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!pngBlob) throw new Error("Không thể tạo file ảnh PNG.");
    return pngBlob;
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

export async function downloadTableQr(table: Pick<Table, "id" | "tableNumber" | "tableName">) {
  const blob = await renderTableQrPngBlob(table);
  triggerDownload(blob, qrFileName(table));
}

export async function downloadAllTableQrsZip(tables: Pick<Table, "id" | "tableNumber" | "tableName">[]) {
  const files: { name: string; data: Uint8Array }[] = [];
  for (const table of tables) {
    const blob = await renderTableQrPngBlob(table);
    const buffer = await blob.arrayBuffer();
    files.push({ name: qrFileName(table), data: new Uint8Array(buffer) });
  }
  const zipBlob = buildZipBlob(files);
  triggerDownload(zipBlob, "QR-Tat-Ca-Ban-Him-Lam.zip");
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Không thể đọc ảnh QR."));
    img.src = src;
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Minimal, standard STORE (uncompressed) ZIP archive builder for PNG files
function buildZipBlob(files: { name: string; data: Uint8Array }[]): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const crc = crc32(file.data);
    const size = file.data.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression method: STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, file.data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory header signature
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + size;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, endRecord] as BlobPart[], { type: "application/zip" });
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
