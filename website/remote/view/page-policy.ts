/** What a page of a vault may do on a phone: run, with what came with it, and reach nothing. */
export const pagePolicy = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' data: blob:",
  "style-src 'unsafe-inline' data: blob:",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data: blob:',
  'connect-src data: blob:',
  'frame-src data: blob:',
  'worker-src blob:',
  "webrtc 'block'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
