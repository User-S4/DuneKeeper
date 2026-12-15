import { timingSafeEqual } from 'node:crypto';

/** Compare a password someone sent with the real one, without leaking how much of it matched. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
