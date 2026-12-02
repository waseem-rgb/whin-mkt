// M06-02: the email builder's document helpers on the screen.
import { describe, expect, it } from 'vitest';
import { applyMarkup, BLOCK_WORDS, documentFromText, type EmailDocument, insertAt, moveTo, newBlock, previewSource, removeBlock, starterDocument, updateBlock } from './email-builder';

const types = (doc: EmailDocument) => doc.blocks.map((block) => block.type);

describe('email builder document (M06-02)', () => {
  it('adds and moves blocks, the footer always last and never removed', () => {
    let doc = starterDocument(BLOCK_WORDS.en);
    expect(types(doc)).toEqual(['text', 'text', 'button', 'footer']);
    doc = insertAt(doc, newBlock('divider', BLOCK_WORDS.en), 99);
    expect(types(doc)).toEqual(['text', 'text', 'button', 'divider', 'footer']);
    doc = moveTo(doc, doc.blocks[3]!.id, 0);
    expect(types(doc)).toEqual(['divider', 'text', 'text', 'button', 'footer']);
    doc = moveTo(doc, doc.blocks[0]!.id, 4);
    expect(types(doc)).toEqual(['text', 'text', 'button', 'divider', 'footer']);
    const footer = doc.blocks.at(-1)!;
    expect(types(removeBlock(doc, footer.id))).toContain('footer');
  });

  it('changes and removes blocks inside columns', () => {
    let doc = insertAt(documentFromText('Hi'), newBlock('columns', BLOCK_WORDS.ar), 1);
    const columns = doc.blocks[1]!;
    if (columns.type !== 'columns') throw new Error('columns');
    const child = columns.columns[0]!.blocks[0]!;
    expect(child).toMatchObject({ type: 'text', text: BLOCK_WORDS.ar.text });
    doc = updateBlock(doc, child.id, (block) => ({ ...block, text: 'x' }) as typeof block);
    doc = removeBlock(doc, columns.columns[1]!.blocks[0]!.id);
    const after = doc.blocks[1]!;
    expect(after.type === 'columns' && after.columns.map((column) => column.blocks.length)).toEqual([1, 0]);
  });

  it('markup buttons wrap the selection or mark the lines', () => {
    expect(applyMarkup('Big sale', 0, 3, 'bold', 'text').text).toBe('**Big** sale');
    expect(applyMarkup('Big sale', 4, 8, 'italic', 'text').text).toBe('Big _sale_');
    expect(applyMarkup('Shop', 0, 4, 'link', 'text').text).toBe('[Shop]({{store_link}})');
    expect(applyMarkup('one\ntwo', 0, 7, 'bullets', 'text').text).toBe('- one\n- two');
    expect(applyMarkup('one\ntwo', 0, 7, 'numbers', 'text').text).toBe('1. one\n2. two');
  });

  it('the preview loads the API pictures through the /api proxy only', () => {
    expect(previewSource('<img src="/v1/assets/a/file"><a href="/v1/x">')).toBe('<img src="/api/v1/assets/a/file"><a href="/v1/x">');
  });
});
