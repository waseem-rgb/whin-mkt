import type { MessageKey } from './catalogue';
import { fillIn } from './locale-basics';

export type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

/** t() over one language's texts. A key without a text shows the key itself (a test catches it). */
export function translator(messages: Record<string, string>): Translate {
  return (key, values) => {
    const text = messages[key] ?? key;
    return values ? fillIn(text, values) : text;
  };
}
