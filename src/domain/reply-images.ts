const image =
  /!\[(?:\\.|[^\]\\])*\]\(\s*(?:<((?:\\.|[^<>\n\\])*)>|((?:\\.|\((?:\\.|[^\s()\\])*\)|[^\s()\\])+))/g;

/**
 * The addresses of the images a reply shows, `![…](figures/loss.png)`, as its
 * Markdown means them. What a remote client may ask to see is among these, so a
 * paired phone reaches the pictures of a conversation and no other file.
 */
export function replyImages(text: string): string[] {
  return [...text.matchAll(image)].map(([, angled, plain]) =>
    (angled ?? plain).replace(/\\([!-/:-@[-`{-~])/g, '$1'),
  );
}
