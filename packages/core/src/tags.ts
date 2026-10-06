import type { Analysis } from './model.ts';

/** The names in the start tag and the end tag of the element that has a tag name at the offset (its ends included); empty if the element has no end tag. */
export function matchingTagsAt(analysis: Pick<Analysis, 'tags'>, offset: number): [number, number][] {
  for (const { open, close } of analysis.tags) {
    if (close && ((open[0] <= offset && offset <= open[1]) || (close[0] <= offset && offset <= close[1]))) return [open, close];
  }
  return [];
}
