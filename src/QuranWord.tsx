import React from 'react';
import { TUCK, splitSmall } from './brandText';

/** one word of the Quran (already through brandText), with its small last letter tucked to it */
export const QuranWord: React.FC<{ w: string }> = ({ w }) => {
  const [word, small] = splitSmall(w);
  return small ? <>{word}<span style={{ marginRight: `-${TUCK}em` }}>{small}</span></> : <>{word}</>;
};
