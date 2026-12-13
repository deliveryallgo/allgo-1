import { useWindowDimensions } from 'react-native';

export interface AuthScale {
  width: number;
  height: number;
  k: number;
  sc: (n: number) => number;
}

export function clampAuthScale(width: number): number {
  return Math.min(1.25, Math.max(0.88, width / 390));
}

export function useAuthScale(): AuthScale {
  const { width, height } = useWindowDimensions();
  const k = clampAuthScale(width);
  const sc = (n: number) => Math.round(n * k);
  return { width, height, k, sc };
}
