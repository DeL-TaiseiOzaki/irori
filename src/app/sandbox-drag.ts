import type { PlacedTask } from '../domain/task';

/** The type of a drag that carries a file out of a Sandbox into a vault's tree. */
export const sandboxDrag = 'application/x-irori-sandbox';

export interface CarriedFile {
  held: PlacedTask;
  file: string;
}
/** A drag's data cannot be read before its drop: what is carried is kept here meanwhile. */
let carrying: CarriedFile | undefined;
export const carry = (file: CarriedFile | undefined) => {
  carrying = file;
};
export const carried = () => carrying;
