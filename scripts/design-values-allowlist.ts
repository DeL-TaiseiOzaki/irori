// Values the renderer may write out although docs/UI-DESIGN.md asks for a token, each with
// its reason. scripts/design-values.ts reads this list and reports an entry nothing matches.

export interface AllowedValue {
  /** Path from the repository root. */
  file: string;
  /** Leave out to allow every kind in the file. */
  kind?: 'color' | 'spacing' | 'font-size' | 'radius';
  /** A part of the reported text; leave out to allow the whole file for the kind. */
  text?: string;
  reason: string;
}

export const designValueAllowlist: AllowedValue[] = [
  {
    file: 'src/app/RemoteControl.tsx',
    kind: 'color',
    reason: 'A QR code is black on white in every theme, or a phone cannot read it.',
  },
  {
    file: 'src/app/TerminalPanel.tsx',
    kind: 'color',
    reason:
      'xterm takes its colours as values: the fallbacks for a token that cannot be read, and its selection.',
  },
  {
    file: 'src/app/TerminalPanel.tsx',
    kind: 'font-size',
    text: 'fontSize: 13',
    reason: 'xterm takes its font size as a number of pixels; 13 is the body size.',
  },
  {
    file: 'src/app/YourAiScreen.tsx',
    kind: 'spacing',
    text: 'paddingLeft: 10 + depth * 14',
    reason:
      'A tree row is indented by its depth, computed as the explorer computes it in BrainPanel.tsx.',
  },
  {
    file: 'src/app/html-frame.css',
    kind: 'color',
    text: 'background: #fff',
    reason: 'An HTML page is drawn on white whatever the theme, as a browser draws it.',
  },
  {
    file: 'src/app/web-pages.css',
    kind: 'color',
    text: 'background: #fff',
    reason: 'A web page is drawn on white whatever the theme, as a browser draws it.',
  },
  {
    file: 'src/app/lightbox.css',
    kind: 'color',
    reason: 'A picture is looked at in a dark room in every theme: its backdrop and controls.',
  },
  {
    file: 'src/app/stage.css',
    kind: 'color',
    text: 'rgba(47, 95, 208',
    reason:
      "What a search found in a PDF or a slide lies on that file's own colours, where the neutral focus wash does not show.",
  },
  {
    file: 'src/app/viewers.css',
    kind: 'color',
    text: 'background: #fff',
    reason: 'A PDF page is white paper whatever the theme.',
  },
  {
    file: 'src/app/viewers.css',
    kind: 'color',
    text: 'rgba(24, 26, 30',
    reason: 'The shadow under a PDF page, on the grey the viewer keeps in every theme.',
  },
  {
    file: 'src/app/viewers.css',
    kind: 'color',
    text: 'rgba(0, 94, 255, 0.25)',
    reason: "A selection over a PDF's own colours, as PDF.js draws it.",
  },
  {
    file: 'src/app/viewers.css',
    kind: 'color',
    text: 'repeating-conic-gradient',
    reason: 'The checkerboard that shows where a picture is transparent.',
  },
  {
    file: 'src/app/viewers.css',
    kind: 'color',
    text: 'background: #000',
    reason: 'A video plays on black.',
  },
  {
    file: 'src/app/page-properties.css',
    kind: 'font-size',
    text: 'font-size: 44px',
    reason: "A page's icon, set to stand beside its title.",
  },
  {
    file: 'src/app/page-properties.css',
    kind: 'font-size',
    text: 'font-size: 32px',
    reason: "A page's title: the note's own display size, above the interface's scale.",
  },
];
