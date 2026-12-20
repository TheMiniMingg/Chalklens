'use strict';
// A stand-in for canvas text metrics under node --test: widths grow with the
// size and the letters (digits 0.56 em, condensed narrower), line box 1.16 em (draw.js LINE),
// cap height 0.7 em. Real fonts are checked by the render tests.
const WIDTH = { '★': 0.9, ' ': 0.28, '.': 0.28, '/': 0.36, '%': 0.85, '—': 0.9, '·': 0.3, $: 0.56, '+': 0.6 };
function measure(text, font) {
  const narrow = font.stretch === 'condensed' ? 0.82 : font.stretch === 'extra-condensed' ? 0.7 : 1;
  const bold = font.weight >= 700 ? 1.04 : 1;
  let em = 0;
  for (const ch of String(text)) em += WIDTH[ch] ?? (/[0-9]/.test(ch) ? 0.56 : /[A-Z]/.test(ch) ? 0.66 : 0.52);
  return { width: em * font.size * narrow * bold, height: 1.16 * font.size, ascent: 0.95 * font.size, capHeight: 0.7 * font.size };
}
module.exports = { measure };
