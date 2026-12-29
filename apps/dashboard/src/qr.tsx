import qrcode from 'qrcode-generator';

/** A QR code of one address, drawn here: nothing is sent anywhere to make it. Black on white in both themes, because cameras need the contrast. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  return (
    <svg role="img" aria-label={label} data-testid="phone-qr" data-url={text} viewBox={`0 0 ${n + 8} ${n + 8}`} width="168" height="168" shapeRendering="crispEdges" style={{ background: '#fff', borderRadius: 6, alignSelf: 'center' }}>
      <path d={d} fill="#000" />
    </svg>
  );
}
