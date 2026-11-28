// A/B switches for performance comparisons: ?perfoff=freeze,skip,popup,lmcell,merge,cell240
export const perfOff = (k: string): boolean =>
  typeof location !== 'undefined' && (new URLSearchParams(location.search).get('perfoff') ?? '').split(',').includes(k);
