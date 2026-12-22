/**
 * Sent: after a reply points the person to a temporary deliverable.
 * Channel: a follow-up request in the same session, then the failure reason
 * if the correction fails to name a durable result.
 */

export const repairWorkReport =
  'irori: Your report links to temporary work or to a file that depends on it. Save the requested deliverable and its dependencies in writable Knowledge or Contents and fix their links. If you are the irori agent, delegate vault changes with `irori call`. Verify the result and reply with permanent paths only. For an SSH vault use its absolute path on the host. If the task produces no deliverable file, remove references to temporary work and reply with the findings only. If you lack a suitable destination or permission, explain what is missing and ask the person. Do not claim completion.';

export const unsafeWorkReport =
  'No permanent result could be verified. Save the deliverable and its dependencies in Knowledge or Contents before reporting completion.';
