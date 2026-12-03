/**
 * SK-12: Shared Unicode-aware identifier splitter (index-time tokenization, no stop-word removal).
 */

const RE_UPPER = /^\p{Lu}$/u;
const RE_LOWER_OR_OTHER_LETTER = /^[\p{Ll}\p{Lt}\p{Lm}\p{Lo}]$/u;
const RE_DIGIT = /^\p{Nd}$/u;

function charClass(ch) {
  if (RE_UPPER.test(ch)) return 'U';
  if (RE_LOWER_OR_OTHER_LETTER.test(ch)) return 'L';
  if (RE_DIGIT.test(ch)) return 'D';
  return 'S';
}

export function splitCodeIdentifierUnicodeV1(identifier) {
  if (typeof identifier !== 'string' || identifier.length === 0) return [];
  const chars = [...identifier];
  const classes = chars.map(charClass);
  const tokens = [];
  const n = chars.length;
  let i = 0;

  while (i < n) {
    if (classes[i] === 'S') {
      i++;
      continue;
    }
    let j = i;
    while (j < n && classes[j] !== 'S') j++;
    const piece = chars.slice(i, j);
    const pCls = classes.slice(i, j);
    i = j;

    const m = piece.length;
    let k = 0;
    while (k < m) {
      if (k + 3 <= m && pCls[k] === 'L' && pCls[k + 1] === 'D') {
        let dEnd = k + 1;
        while (dEnd < m && pCls[dEnd] === 'D') dEnd++;
        if (
          dEnd - (k + 1) >= 1 &&
          dEnd - (k + 1) <= 2 &&
          dEnd < m &&
          pCls[dEnd] === 'L' &&
          (dEnd + 1 === m || pCls[dEnd + 1] === 'U')
        ) {
          tokens.push(piece.slice(k, dEnd + 1).join('').toLowerCase());
          k = dEnd + 1;
          continue;
        }
      }

      if (pCls[k] === 'D') {
        let dEnd = k;
        while (dEnd < m && pCls[dEnd] === 'D') dEnd++;
        if (
          dEnd < m &&
          (piece[dEnd] === 'd' || piece[dEnd] === 'D') &&
          (dEnd + 1 === m || pCls[dEnd + 1] !== 'L')
        ) {
          tokens.push(piece.slice(k, dEnd + 1).join('').toLowerCase());
          k = dEnd + 1;
          continue;
        }
        tokens.push(piece.slice(k, dEnd).join('').toLowerCase());
        k = dEnd;
        continue;
      }

      if (pCls[k] === 'U') {
        let uEnd = k;
        while (uEnd < m && pCls[uEnd] === 'U') uEnd++;
        if (
          uEnd - k >= 2 &&
          uEnd < m &&
          piece[uEnd] === 's' &&
          (uEnd + 1 === m || pCls[uEnd + 1] !== 'L')
        ) {
          tokens.push(piece.slice(k, uEnd + 1).join('').toLowerCase());
          k = uEnd + 1;
          continue;
        }
        if (uEnd - k >= 2 && uEnd < m && pCls[uEnd] === 'L') {
          tokens.push(piece.slice(k, uEnd - 1).join('').toLowerCase());
          k = uEnd - 1;
          continue;
        }
        let end = uEnd;
        if (end < m && pCls[end] === 'L') {
          while (end < m && pCls[end] === 'L') end++;
          const dStart = end;
          while (end < m && pCls[end] === 'D') end++;
          if (
            end > dStart &&
            end < m &&
            (piece[end] === 'd' || piece[end] === 'D') &&
            (end + 1 === m || pCls[end + 1] !== 'L')
          ) {
            end = dStart;
          }
        } else if (end === uEnd) {
          while (end < m && pCls[end] === 'D') end++;
        }
        tokens.push(piece.slice(k, end).join('').toLowerCase());
        k = end;
        continue;
      }

      let end = k;
      while (end < m && pCls[end] === 'L') end++;
      const dStart = end;
      while (end < m && pCls[end] === 'D') end++;
      if (
        end > dStart &&
        end < m &&
        (piece[end] === 'd' || piece[end] === 'D') &&
        (end + 1 === m || pCls[end + 1] !== 'L')
      ) {
        end = dStart;
      }
      tokens.push(piece.slice(k, end).join('').toLowerCase());
      k = end;
    }
  }

  return tokens;
}
