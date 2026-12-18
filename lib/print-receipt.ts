import { DEFAULT_CURRENCY, formatCurrencyTotals, formatMoney } from "@/lib/format";
import { getStoreSettings } from "@/lib/store-settings";
import type { Currency } from "@/types";

export interface ReceiptLine {
  name: string;
  nameJa?: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  currency?: Currency;
  note?: string;
}

export interface ReceiptData {
  tableNumber: string;
  tableName?: string;
  orderCodes: string[];
  lines: ReceiptLine[];
  generalNote?: string;
  paid: boolean;
  cashierName?: string;
  defaultCurrency?: Currency;
  discount?: number;
  paymentMethod?: "cash" | "transfer" | "card";
  cashReceived?: number;
  changeAmount?: number;
}

function escapeHtml(value: string) {
  return value
    .normalize("NFC")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatPrintTime(date = new Date()) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())} ${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

export function printK80Receipt(data: ReceiptData) {
  const store = getStoreSettings();
  const fallbackCurrency = data.defaultCurrency ?? store.defaultCurrency ?? DEFAULT_CURRENCY;
  const primaryCurrency = data.lines[0]?.currency ?? fallbackCurrency;
  const totalQty = data.lines.reduce((sum, line) => sum + line.quantity, 0);
  const rawSubtotal = data.lines.reduce((sum, line) => sum + line.totalPrice, 0);
  const discount = Math.max(0, data.discount ?? 0);
  const subtotalLabel = formatCurrencyTotals(
    data.lines.map((line) => ({ amount: line.totalPrice, currency: line.currency ?? fallbackCurrency })),
    fallbackCurrency,
  );
  const grandTotal =
    discount > 0
      ? formatMoney(Math.max(0, rawSubtotal - discount), primaryCurrency)
      : subtotalLabel;
  const methodLabel =
    data.paymentMethod === "transfer"
      ? "Chuyển khoản / QR"
      : data.paymentMethod === "card"
        ? "Thẻ / カード"
        : data.paymentMethod === "cash"
          ? "Tiền mặt / 現金"
          : "";
  const printedAt = formatPrintTime();

  const rowsHtml = data.lines
    .map((line) => {
      const currency = line.currency ?? fallbackCurrency;
      const jaHtml = line.nameJa ? `<div class="ja">${escapeHtml(line.nameJa)}</div>` : "";
      const noteHtml = line.note ? `<div class="note">* ${escapeHtml(line.note)}</div>` : "";
      return `
        <tr>
          <td class="col-item">
            <div class="item-name">${escapeHtml(line.name)}</div>
            ${jaHtml}
            <div class="unit-price">${line.quantity} x ${escapeHtml(formatMoney(line.unitPrice, currency))}</div>
            ${noteHtml}
          </td>
          <td class="col-total">${escapeHtml(formatMoney(line.totalPrice, currency))}</td>
        </tr>
      `;
    })
    .join("");

  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>Bill Ban ${escapeHtml(data.tableNumber)}</title>
  <style>
    @page {
      size: 80mm auto;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-family: "Segoe UI", Arial, "Helvetica Neue", Roboto, "Meiryo", "Yu Gothic", "Hiragino Kaku Gothic ProN", sans-serif;
      font-size: 12px;
      line-height: 1.38;
    }
    .receipt {
      width: 72mm;
      margin: 0 auto;
      padding: 3mm 1.5mm 14mm;
    }
    .center {
      text-align: center;
    }
    .brand {
      font-size: 16px;
      font-weight: 800;
      letter-spacing: 0.3px;
    }
    .brand-ja {
      font-size: 12px;
      font-weight: 700;
      margin-top: 1px;
    }
    .addr {
      font-size: 10px;
      margin-top: 3px;
    }
    .divider {
      border-top: 1px dashed #000;
      margin: 7px 0;
    }
    .title {
      font-size: 14px;
      font-weight: 800;
      margin: 4px 0 6px;
    }
    .meta {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
    }
    .meta td {
      padding: 1.5px 0;
      vertical-align: top;
    }
    .meta td.r {
      text-align: right;
      font-weight: 600;
    }
    table.items {
      width: 100%;
      border-collapse: collapse;
    }
    table.items th {
      font-size: 11px;
      font-weight: 700;
      border-bottom: 1px solid #000;
      padding: 3px 0;
      text-align: left;
    }
    table.items th.r {
      text-align: right;
    }
    table.items td {
      padding: 4px 0;
      vertical-align: top;
      border-bottom: 1px dotted #999;
    }
    .col-item {
      padding-right: 6px;
    }
    .item-name {
      font-size: 12px;
      font-weight: 700;
      word-break: break-word;
    }
    .ja {
      font-size: 10.5px;
    }
    .unit-price {
      font-size: 10.5px;
      margin-top: 1px;
    }
    .note {
      font-size: 10px;
      font-style: italic;
      margin-top: 1px;
    }
    .col-total {
      text-align: right;
      white-space: nowrap;
      font-size: 12px;
      font-weight: 700;
    }
    .summary {
      width: 100%;
      border-collapse: collapse;
      margin-top: 4px;
    }
    .summary td {
      padding: 2px 0;
    }
    .summary .r {
      text-align: right;
    }
    .grand td {
      font-size: 15px;
      font-weight: 800;
      padding-top: 5px;
    }
    .status-tag {
      display: inline-block;
      margin-top: 5px;
      padding: 2px 8px;
      border: 1px solid #000;
      font-size: 11px;
      font-weight: 700;
    }
    .general-note {
      font-size: 11px;
      margin-top: 5px;
      padding: 4px;
      border: 1px dashed #000;
    }
    .footer {
      margin-top: 8px;
      font-size: 11px;
      font-weight: 600;
    }
    .footer-ja {
      font-size: 10px;
      margin-top: 2px;
    }
  </style>
</head>
<body>
  <div class="receipt">
    <div class="center">
      <div class="brand">${escapeHtml(store.name.toUpperCase())}</div>
      ${store.subtitle ? `<div class="brand-ja">${escapeHtml(store.subtitle)}</div>` : ""}
      ${store.address ? `<div class="addr">${escapeHtml(store.address)}</div>` : ""}
      ${store.phone ? `<div class="addr">TEL: ${escapeHtml(store.phone)}</div>` : ""}
    </div>

    <div class="divider"></div>

    <div class="center title">${data.paid ? "HÓA ĐƠN THANH TOÁN / 領収書" : "PHIẾU TẠM TÍNH / お会計"}</div>

    <table class="meta">
      <tr>
        <td>Bàn / テーブル:</td>
        <td class="r">Bàn ${escapeHtml(data.tableNumber)}${data.tableName && data.tableName.toLowerCase() !== `bàn ${data.tableNumber}`.toLowerCase() ? ` (${escapeHtml(data.tableName)})` : ""}</td>
      </tr>
      <tr>
        <td>Mã đơn:</td>
        <td class="r">${escapeHtml(data.orderCodes.join(", "))}</td>
      </tr>
      <tr>
        <td>Thời gian:</td>
        <td class="r">${escapeHtml(printedAt)}</td>
      </tr>
      ${data.cashierName ? `<tr><td>Thu ngân:</td><td class="r">${escapeHtml(data.cashierName)}</td></tr>` : ""}
    </table>

    <div class="divider"></div>

    <table class="items">
      <thead>
        <tr>
          <th>Món / メニュー</th>
          <th class="r">Thành tiền</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    ${data.generalNote ? `<div class="general-note">Ghi chú: ${escapeHtml(data.generalNote)}</div>` : ""}

    <table class="summary">
      <tr>
        <td>Tổng số món:</td>
        <td class="r">${totalQty} món</td>
      </tr>
      ${
        discount > 0
          ? `<tr>
        <td>Tạm tính / 小計:</td>
        <td class="r">${escapeHtml(subtotalLabel)}</td>
      </tr>
      <tr>
        <td>Giảm giá / 割引:</td>
        <td class="r">-${escapeHtml(formatMoney(discount, primaryCurrency))}</td>
      </tr>`
          : ""
      }
      <tr class="grand">
        <td>TỔNG CỘNG / 合計</td>
        <td class="r">${escapeHtml(grandTotal)}</td>
      </tr>
      ${
        methodLabel
          ? `<tr>
        <td>Hình thức:</td>
        <td class="r">${escapeHtml(methodLabel)}</td>
      </tr>`
          : ""
      }
      ${
        typeof data.cashReceived === "number" && data.cashReceived > 0
          ? `<tr>
        <td>Khách đưa / お預り:</td>
        <td class="r">${escapeHtml(formatMoney(data.cashReceived, primaryCurrency))}</td>
      </tr>`
          : ""
      }
      ${
        typeof data.changeAmount === "number" && data.changeAmount >= 0 && typeof data.cashReceived === "number" && data.cashReceived > 0
          ? `<tr>
        <td>Tiền thối / お釣り:</td>
        <td class="r">${escapeHtml(formatMoney(data.changeAmount, primaryCurrency))}</td>
      </tr>`
          : ""
      }
    </table>

    <div class="center">
      <span class="status-tag">${data.paid ? "ĐÃ THANH TOÁN · 領収済" : "CHƯA THANH TOÁN · 未払い"}</span>
    </div>

    <div class="divider"></div>

    ${store.receiptFooter ? `<div class="center footer">${escapeHtml(store.receiptFooter)}</div>` : ""}
    ${store.receiptFooterSub ? `<div class="center footer-ja">${escapeHtml(store.receiptFooterSub)}</div>` : ""}
  </div>
</body>
</html>`;

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    iframe.remove();
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  const printAndCleanup = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => iframe.remove(), 1500);
    }
  };

  setTimeout(printAndCleanup, 120);
}
