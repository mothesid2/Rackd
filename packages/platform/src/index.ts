import { webPlatform } from './web';
import type { Platform } from './types';

export * from './types';
export { clearAllCaches, standalone } from './web';

let current: Platform = webPlatform;
/** Application code gets adapters here. A native wrapper calls setPlatform() once at startup with its own implementations. */
export const platform = (): Platform => current;
export const setPlatform = (p: Platform): void => { current = p; };
