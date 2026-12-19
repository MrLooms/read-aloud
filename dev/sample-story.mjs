// An invented story used by the sample PDF makers and the OCR test. Nothing here is from a real book.
const names = ['Mira', 'Tomas', 'Anya', 'Jules'];
const places = ['the old mill', 'the harbour', 'the orchard gate', 'the lighthouse stairs', 'the market square'];
export const sentence = (n) => `${names[n % 4]} walked toward ${places[n % 5]} and counted ${n % 7 + 3} gulls on the rail, because counting helped when the wind grew loud.`;
export const paragraph = (seed) => Array.from({ length: 5 + (seed % 3) }, (_, k) => sentence(seed + k)).join(' ');
export const chapterTitles = ['The Gulls', 'The Lighthouse', 'The Market'];
// [{ title, paragraphs: [...] }]
export const story = (paragraphsPerChapter = 9) => chapterTitles.map((title, c) => ({
  title, paragraphs: Array.from({ length: paragraphsPerChapter }, (_, p) => paragraph(c * 50 + p * 4)),
}));
