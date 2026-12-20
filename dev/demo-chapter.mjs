// The made-up demo book. Each sentence ends with its own number, so a speech matcher can tell every part of it apart
// (the plain sample story repeats itself, which a real novel does not).
import { paragraph } from './sample-story.mjs';

export function demoChapter(n) {
  let k = n * 1000;
  return Array.from({ length: 8 }, (_, p) => paragraph(n * 10 + p).replace(/ on the rail,/g, () => ' on rail ' + (k++) + ',')).join('\n\n');
}
