// M04 system test (CW2): the names of campaigns, activities and A/B tests are one line of plain
// text. They show in lists, the calendar, the ICS file, CSV exports and the Inbox, so new lines,
// tabs and other control characters (C0, DEL, C1, line and paragraph separators) are refused.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

export function isPlainName(text: string): boolean {
  return !CONTROL.test(text);
}
