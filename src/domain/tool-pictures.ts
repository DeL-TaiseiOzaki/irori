import type { StepView } from './agent-steps';
import { imageMimeType } from './viewers';

/** A picture a tool's result carries as bytes, in base64. */
export interface CarriedPicture {
  extension: string;
  data: string;
}

const extensions: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

/**
 * The pictures a result's JSON carries, and that JSON without their bytes (ADR 105):
 * Claude Code's `source`, an MCP server's `data` and `mimeType`, a data URL, and what
 * Codex's image generation gives back.
 */
export function takePictures(details: string) {
  if (!/base64|"data"|data:image\/|"imageGeneration"/.test(details)) return undefined;
  const pictures: CarriedPicture[] = [];
  const take = (type: unknown, data: string, was: string) => {
    const extension = extensions[String(type).toLowerCase()];
    if (!extension || !data) return was;
    pictures.push({ extension, data });
    return '…';
  };
  let value: unknown;
  try {
    value = JSON.parse(details, function (this: Record<string, unknown>, key, item) {
      if (typeof item !== 'string') return item;
      const url = /^data:(image\/[a-z]+);base64,/i.exec(item);
      if (url) return take(url[1], item.slice(url[0].length), item);
      if (key === 'data') return take(this.mimeType ?? this.media_type, item, item);
      if (key === 'result' && this.type === 'imageGeneration') return take('image/png', item, item);
      return item;
    });
  } catch {
    // Words, not JSON.
    return undefined;
  }
  return pictures.length ? { details: JSON.stringify(value), pictures } : undefined;
}

/** The picture file a step read, when the step is a read that went well. */
export function pictureFile(view: StepView) {
  return view.verb === 'Read' && view.path && !view.failed && imageMimeType(view.target)
    ? view.target
    : undefined;
}
