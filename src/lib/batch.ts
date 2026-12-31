export type Balance = { free: number; month: string; rate: number | null };
export function canPayTopUp(extra: number, rate: number | null) {
  return rate !== null && extra * rate >= 50 && extra * rate <= 99999999;
}

export function allocateBatch(minutes: number[], balance: Balance) {
  let left = balance.free;
  return minutes.map(duration => {
    const free = Math.min(left, duration);
    left -= free;
    const extra = duration - free;
    return { free, extra, cents: extra && balance.rate ? extra * balance.rate : null };
  });
}

export function defaultSelection(minutes: number[], free: number) {
  return minutes.map(duration => {
    if (duration > free) return false;
    free -= duration;
    return true;
  });
}
