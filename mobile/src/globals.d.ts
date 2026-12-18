/** The active role, written once at role selection. A global rather than a
 *  context because exactly one component reads it and a provider would be
 *  ceremony for a single string. */
declare global {
  // eslint-disable-next-line no-var
  var __kcRole: 'collector' | 'recycler' | undefined;
  // eslint-disable-next-line no-var
  var __kcLocality: string | undefined;
}

export {};
