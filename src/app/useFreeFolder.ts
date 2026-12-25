import { useResource } from './useResource';

const host = window.irori;

/**
 * The folder a new vault gets in `parent`: `name`, or the first free name after it
 * (ADR 107). `name` while it is being looked up.
 */
export function useFreeFolder(parent: string, name: string) {
  const free = useResource(
    async () => ({ parent, name, folder: await host.freeFolder(parent, name) }),
    [parent, name],
    { enabled: !!parent && !!name, delay: 150 },
  );
  const found = free.data;
  return found && found.parent === parent && found.name === name ? found.folder : name;
}
