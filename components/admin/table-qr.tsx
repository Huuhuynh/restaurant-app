"use client";

import { QRCodeSVG } from "qrcode.react";

export function TableQr({ token, id, size = 112 }: { token: string; id?: string; size?: number }) {
  const url = `${window.location.origin}/customer?t=${token}`;
  return <QRCodeSVG id={id} includeMargin size={size} value={url} />;
}
