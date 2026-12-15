export function parseMeetingHints(input: string) {
  const unique = [...new Set(input.split(/[\n,，、]/u).map(word => word.trim()).filter(Boolean))];
  const valid = unique.filter(word => Array.from(word).length <= 30);
  const words = valid.slice(0, 200);
  return { words, ignored: unique.length - words.length };
}
