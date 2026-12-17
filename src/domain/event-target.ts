// Kept apart from agent-log so the phone's page (ADR 092) can use it without zod.

/** The file or command a tool or a request is about, read from its JSON details. */
export function eventTarget(details?: string) {
  if (!details) return '';
  try {
    const value = JSON.parse(details) as Record<string, unknown>;
    const input = (value.input ?? value) as Record<string, unknown>;
    for (const key of [
      'file_path',
      'path',
      'filePath',
      'notebook_path',
      'command',
      'pattern',
      'url',
    ])
      if (typeof input[key] === 'string') return input[key] as string;
    if (Array.isArray(input.changes) && typeof input.changes[0]?.path === 'string')
      return input.changes[0].path as string;
  } catch {
    // Details that are not JSON name nothing more than the event's own text.
  }
  return '';
}
