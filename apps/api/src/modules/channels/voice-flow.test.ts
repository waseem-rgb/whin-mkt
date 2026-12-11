// M20-09: Twilio and Exotel call flows, signatures and callbacks with recorded answers and no network.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { exotelCallAnswer, exotelCallRequest, keyMeaning, readExotel, readTwilio, twilioCallAnswer, twilioCallRequest, twilioSignature, twimlAfterKey, twimlMenu, verifyTwilio } from './voice-flow.js';

const answers = JSON.parse(readFileSync(new URL('./fixtures/voice-answers.json', import.meta.url), 'utf8'));
const script = { language: 'hi' as const, text: 'दिवाली सेल: आज 20% छूट <सब पर>', recordingUrl: null };

describe('M20-09 voice call flows', () => {
  it('the menu in TwiML: the message, then 1 / 2 / 9; the key answers', () => {
    const menu = twimlMenu(script, 'https://api.example/v1/channels/webhooks/x?kind=gather');
    expect(menu).toContain('<Gather numDigits="1"');
    expect(menu).toContain('language="hi-IN"');
    expect(menu).toContain('&lt;सब पर&gt;');
    expect(menu).toContain('action="https://api.example/v1/channels/webhooks/x?kind=gather"');
    expect(twimlMenu({ language: 'en', text: null, recordingUrl: 'https://cdn.example/offer.mp3' }, 'https://g')).toContain('<Play>https://cdn.example/offer.mp3</Play>');
    expect(twimlAfterKey(script, '1', 'https://g')).toContain('<Hangup/>');
    expect(twimlAfterKey(script, '2', 'https://g')).toContain('नहीं आएँगी');
    expect(twimlAfterKey(script, '9', 'https://g')).toContain('<Gather');
    expect([keyMeaning('1'), keyMeaning('2'), keyMeaning('9'), keyMeaning('5')]).toEqual(['callback', 'stop', 'repeat', null]);
  });

  it('Twilio: the call request, its answers, the signature and the callbacks', () => {
    const request = twilioCallRequest({ accountSid: 'AC00000000000000000000000000000000', authToken: 'token-1', to: '+919820031676', from: '+14155550100', twiml: '<Response/>', statusUrl: 'https://api.example/cb' });
    expect(request.url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC00000000000000000000000000000000/Calls.json');
    expect(request.headers.Authorization).toBe(`Basic ${Buffer.from('AC00000000000000000000000000000000:token-1').toString('base64')}`);
    const form = new URLSearchParams(request.body.toString());
    expect(form.get('To')).toBe('+919820031676');
    expect(form.getAll('StatusCallbackEvent')).toEqual(['initiated', 'ringing', 'answered', 'completed']);
    expect(twilioCallAnswer(answers.twilioCreated.status, answers.twilioCreated.body)).toEqual({ ok: true, id: 'CA5f1f1d2c3b4a59687766554433221100' });
    expect(twilioCallAnswer(answers.twilioBadNumber.status, answers.twilioBadNumber.body)).toEqual({ ok: false, failure: 'number_invalid' });
    expect(twilioCallAnswer(answers.twilioAuth.status, answers.twilioAuth.body)).toEqual({ ok: false, failure: 'credential_rejected' });
    const url = 'https://api.example/v1/channels/webhooks/abc';
    const signature = twilioSignature('token-1', url, answers.twilioStatusCompleted);
    expect(verifyTwilio('token-1', url, answers.twilioStatusCompleted, signature)).toBe(true);
    expect(verifyTwilio('token-2', url, answers.twilioStatusCompleted, signature)).toBe(false);
    expect(verifyTwilio('token-1', url, { ...answers.twilioStatusCompleted, CallDuration: '43' }, signature)).toBe(false);
    expect(readTwilio(answers.twilioStatusCompleted)).toEqual({ callId: 'CA5f1f1d2c3b4a59687766554433221100', status: 'completed', duration: 42, digit: null });
    expect(readTwilio(answers.twilioGather1)).toMatchObject({ digit: '1', status: null });
  });

  it('Exotel: the call request, its answer and the callbacks (status and the key from Passthru)', () => {
    const request = exotelCallRequest({ accountSid: 'lotusretail1', apiKey: 'key', apiToken: 'tok', subdomain: 'api.exotel.com', to: '09820031676', callerId: '08047112345', flowUrl: 'http://my.exotel.com/lotusretail1/exoml/start_voice/12345', statusUrl: 'https://api.example/cb?token=t' });
    expect(request.url).toBe('https://api.exotel.com/v1/Accounts/lotusretail1/Calls/connect.json');
    expect(new URLSearchParams(request.body.toString()).get('CallerId')).toBe('08047112345');
    expect(exotelCallAnswer(answers.exotelCreated.status, answers.exotelCreated.body)).toEqual({ ok: true, id: 'b6cfaf0c2f7e4f4bb1d0a5c3e9d81234' });
    expect(exotelCallAnswer(401, '{}')).toEqual({ ok: false, failure: 'credential_rejected' });
    expect(readExotel(answers.exotelStatusBusy)).toEqual({ callId: 'b6cfaf0c2f7e4f4bb1d0a5c3e9d81234', status: 'busy', duration: 0, digit: null });
    expect(readExotel(answers.exotelPassthru2)).toMatchObject({ digit: '2', status: null });
  });
});
