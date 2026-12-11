// M20-09: voice calls with an IVR menu, built without any network (tested with fixtures):
// - the menu: the spoken text (EN/AR/HI) or a recording link, then "press 1 for a call back,
//   2 to stop these calls, 9 to hear this again";
// - Twilio: the call (POST …/Accounts/<sid>/Calls.json, the TwiML inline, status callbacks), the
//   TwiML of the menu and of each key's answer, and X-Twilio-Signature
//   (base64 HMAC-SHA1 of the address + the sorted form fields, with the auth token);
// - Exotel: the call (POST …/v1/Accounts/<sid>/Calls/connect.json with the flow address and the
//   status callback), its callback fields; Exotel signs nothing, so the callback address carries our
//   token (?token=…, checked like a shared secret).
import { createHmac, timingSafeEqual } from 'node:crypto';

export type VoiceLanguage = 'en' | 'ar' | 'hi';
export type VoiceScript = { language: VoiceLanguage; text: string | null; recordingUrl: string | null };
export type BuiltRequest = { method: 'POST'; url: string; headers: Record<string, string>; body: Buffer };
export type CallStatus = 'ringing' | 'answered' | 'completed' | 'no_answer' | 'busy' | 'failed';

/** The menu read after the message, in the call's language. */
export const MENU_WORDS: Record<VoiceLanguage, { menu: string; callback: string; stopped: string; bye: string }> = {
  en: { menu: 'Press 1 to ask for a call back. Press 2 to stop these calls. Press 9 to hear this message again.', callback: 'Thank you. We will call you back soon.', stopped: 'You will not get these calls again. Goodbye.', bye: 'Goodbye.' },
  ar: { menu: 'اضغط 1 لطلب معاودة الاتصال. اضغط 2 لإيقاف هذه المكالمات. اضغط 9 لسماع الرسالة مرة أخرى.', callback: 'شكرًا لك. سنعاود الاتصال بك قريبًا.', stopped: 'لن تصلك هذه المكالمات مرة أخرى. مع السلامة.', bye: 'مع السلامة.' },
  hi: { menu: 'कॉल बैक के लिए 1 दबाएँ। ये कॉल बंद करने के लिए 2 दबाएँ। यह संदेश फिर से सुनने के लिए 9 दबाएँ।', callback: 'धन्यवाद। हम जल्द ही आपको वापस कॉल करेंगे।', stopped: 'अब आपको ये कॉल नहीं आएँगी। नमस्ते।', bye: 'नमस्ते।' },
};
const TWILIO_VOICE: Record<VoiceLanguage, string> = { en: 'en-IN', ar: 'arb', hi: 'hi-IN' };

const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** What a key press means: 1 call back (a lead), 2 stop calls (consent withdrawn), 9 repeat. */
export function keyMeaning(digit: string | null | undefined): 'callback' | 'stop' | 'repeat' | null {
  if (digit === '1') return 'callback';
  if (digit === '2') return 'stop';
  if (digit === '9') return 'repeat';
  return null;
}

/** Twilio: the menu (the message, then one key; the key goes to the gather address). */
export function twimlMenu(script: VoiceScript, gatherUrl: string): string {
  const say = (text: string) => `<Say language="${TWILIO_VOICE[script.language]}">${xml(text)}</Say>`;
  const message = script.recordingUrl ? `<Play>${xml(script.recordingUrl)}</Play>` : say(script.text ?? '');
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Gather numDigits="1" timeout="8" action="${xml(gatherUrl)}" method="POST">${message}${say(MENU_WORDS[script.language].menu)}</Gather>${say(MENU_WORDS[script.language].bye)}</Response>`;
}

/** Twilio: the answer to a key. */
export function twimlAfterKey(script: VoiceScript, digit: string | null, gatherUrl: string): string {
  const meaning = keyMeaning(digit);
  if (meaning === 'repeat' || meaning === null) return twimlMenu(script, gatherUrl);
  const words = MENU_WORDS[script.language];
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say language="${TWILIO_VOICE[script.language]}">${xml(meaning === 'callback' ? words.callback : words.stopped)}</Say><Hangup/></Response>`;
}

export function twilioCallRequest(input: { accountSid: string; authToken: string; to: string; from: string; twiml: string; statusUrl: string }): BuiltRequest {
  const form = new URLSearchParams({ To: input.to, From: input.from, Twiml: input.twiml, StatusCallback: input.statusUrl, StatusCallbackMethod: 'POST', MachineDetection: 'Enable' });
  for (const event of ['initiated', 'ringing', 'answered', 'completed']) form.append('StatusCallbackEvent', event);
  return {
    method: 'POST',
    url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(input.accountSid)}/Calls.json`,
    headers: { Authorization: `Basic ${Buffer.from(`${input.accountSid}:${input.authToken}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: Buffer.from(form.toString()),
  };
}

export function twilioCallAnswer(status: number, text: string): { ok: true; id: string } | { ok: false; failure: string } {
  try {
    const json = JSON.parse(text) as { sid?: unknown; code?: unknown };
    if (status >= 200 && status < 300 && typeof json.sid === 'string') return { ok: true, id: json.sid };
    if (status === 401) return { ok: false, failure: 'credential_rejected' };
    if (json.code === 21211 || json.code === 21614 || json.code === 13224) return { ok: false, failure: 'number_invalid' };
  } catch {
    // not JSON
  }
  if (status === 429 || status >= 500) return { ok: false, failure: 'provider_unreachable' };
  return { ok: false, failure: 'provider_rejected' };
}

/** X-Twilio-Signature: base64 HMAC-SHA1(auth token, the full address + each form field name and value, sorted by name). */
export function twilioSignature(authToken: string, url: string, form: Record<string, string>): string {
  const data = url + Object.keys(form).sort().map((name) => name + form[name]).join('');
  return createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64');
}

export function verifyTwilio(authToken: string, url: string, form: Record<string, string>, signature: string | undefined): boolean {
  if (!signature) return false;
  const expected = Buffer.from(twilioSignature(authToken, url, form));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

const TWILIO_STATUS: Record<string, CallStatus> = { ringing: 'ringing', 'in-progress': 'answered', answered: 'answered', completed: 'completed', busy: 'busy', 'no-answer': 'no_answer', failed: 'failed', canceled: 'failed' };

/** A Twilio callback (status or the gather of a key). */
export function readTwilio(form: Record<string, string>): { callId: string; status: CallStatus | null; duration: number | null; digit: string | null } | null {
  const callId = form.CallSid;
  if (!callId || !/^CA[0-9a-f]{32}$/i.test(callId)) return null;
  const duration = form.CallDuration && /^\d{1,6}$/.test(form.CallDuration) ? Number(form.CallDuration) : null;
  const digit = form.Digits && /^[0-9*#]$/.test(form.Digits) ? form.Digits : null;
  return { callId, status: digit ? null : (TWILIO_STATUS[form.CallStatus ?? ''] ?? null), duration, digit };
}

export function exotelCallRequest(input: { accountSid: string; apiKey: string; apiToken: string; subdomain: string; to: string; callerId: string; flowUrl: string; statusUrl: string }): BuiltRequest {
  const form = new URLSearchParams({ From: input.to, CallerId: input.callerId, Url: input.flowUrl, StatusCallback: input.statusUrl, 'StatusCallbackEvents[0]': 'terminal', CallType: 'trans' });
  return {
    method: 'POST',
    url: `https://${input.subdomain}/v1/Accounts/${encodeURIComponent(input.accountSid)}/Calls/connect.json`,
    headers: { Authorization: `Basic ${Buffer.from(`${input.apiKey}:${input.apiToken}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: Buffer.from(form.toString()),
  };
}

export function exotelCallAnswer(status: number, text: string): { ok: true; id: string } | { ok: false; failure: string } {
  try {
    const json = JSON.parse(text) as { Call?: { Sid?: unknown }; RestException?: { Status?: unknown } };
    if (status >= 200 && status < 300 && typeof json.Call?.Sid === 'string') return { ok: true, id: json.Call.Sid };
  } catch {
    // not JSON
  }
  if (status === 401 || status === 403) return { ok: false, failure: 'credential_rejected' };
  if (status === 429 || status >= 500) return { ok: false, failure: 'provider_unreachable' };
  return { ok: false, failure: 'provider_rejected' };
}

const EXOTEL_STATUS: Record<string, CallStatus> = { 'in-progress': 'answered', completed: 'completed', busy: 'busy', 'no-answer': 'no_answer', failed: 'failed', canceled: 'failed' };

/** An Exotel status callback or the Passthru of the key-press applet (digits). */
export function readExotel(form: Record<string, string>): { callId: string; status: CallStatus | null; duration: number | null; digit: string | null } | null {
  const callId = form.CallSid;
  if (!callId || !/^[0-9a-z]{20,40}$/i.test(callId)) return null;
  const digits = (form.digits ?? form.Digits ?? '').replace(/"/g, '');
  const digit = /^[0-9*#]$/.test(digits) ? digits : null;
  const durationText = form.ConversationDuration ?? form.Duration ?? '';
  return { callId, status: digit ? null : (EXOTEL_STATUS[form.Status ?? form.CallStatus ?? ''] ?? null), duration: /^\d{1,6}$/.test(durationText) ? Number(durationText) : null, digit };
}
