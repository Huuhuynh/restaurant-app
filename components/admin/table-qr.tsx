"use client";

import { QRCodeSVG } from "qrcode.react";

export function TableQr({ token }: { token: string }) {
  const url = `${window.location.origin}/customer?t=${token}`;
  return <QRCodeSVG includeMargin size={112} value={url} />;
}
