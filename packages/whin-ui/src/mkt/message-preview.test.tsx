// M05-03: MessagePreview shows a template on its channel as text (never HTML).
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MessagePreview } from './message-preview';

const labels = { preview: 'Preview', subject: 'Subject', preheader: 'Preheader', from: 'From' };

describe('MessagePreview (M05-03)', () => {
  it('WhatsApp: header, body, footer and buttons; values stay text', () => {
    render(
      <MessagePreview
        channel="whatsapp"
        fields={{ header: 'Happy Diwali', body: 'Hello <b>Sam</b>', footer: 'Reply Stop offers' }}
        buttons={[{ type: 'quick_reply', text: 'Stop offers' }]}
        brandName="Lotus Home"
        language="en"
        direction="ltr"
        labels={labels}
      />,
    );
    expect(screen.getByLabelText('Preview').getAttribute('dir')).toBe('ltr');
    expect(screen.getByText('Hello <b>Sam</b>')).toBeTruthy();
    expect(document.querySelector('b')).toBeNull();
    expect(screen.getByText('Stop offers')).toBeTruthy();
  });

  it('email in Arabic: right to left, the inbox line and the kit footer; compact hides the body', () => {
    const { rerender } = render(
      <MessagePreview channel="email" fields={{ subject: 'رمضان كريم', preheader: 'تشكيلة', body: 'مرحبًا' }} footer={['ديزرت بلوم']} brandName="Desert Bloom" language="ar" direction="rtl" labels={labels} />,
    );
    expect(screen.getByLabelText('Preview').getAttribute('dir')).toBe('rtl');
    expect(screen.getByText('ديزرت بلوم')).toBeTruthy();
    rerender(<MessagePreview compact channel="email" fields={{ subject: 'رمضان كريم', body: 'مرحبًا' }} brandName="Desert Bloom" language="ar" direction="rtl" labels={labels} />);
    expect(screen.queryByText('مرحبًا')).toBeNull();
  });
});
