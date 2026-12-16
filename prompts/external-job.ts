/**
 * A task submitted through a desktop connection the person created.
 * Sent as the native vault agent's request, after irori's normal vault Schema
 * introduction. The approved connection label is attribution, not a provider identity.
 */
export function externalJobPrompt(label: string, jobId: string, task: string): string {
  return [
    `irori: this task was submitted through the person's external connection ${JSON.stringify(label)}, job ${JSON.stringify(jobId)}.`,
    "Work in this vault with its own Schema and the CLI's normal permissions. Report the result and anything that still needs the person's attention.",
    '',
    task,
  ].join('\n');
}

/** The native conversation is visibly attributable even before its first reply. */
export function externalJobTitle(label: string, jobId: string): string {
  return `External: ${label} · ${jobId.slice(0, 8)}`.slice(0, 200);
}
