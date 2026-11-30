import { base44 } from '@/api/base44Client';
import { isNativeApp, isIPhoneApp, phonePlatform, plugin, waitForPlugin } from '@/lib/phone';
import { track } from '@/lib/activity';

// Full-screen alarms (Anna, Nov 30 2026: "add full screen alarms options for
// this app, just like ADHDone. My mom keeps missing the notifications on her
// iPhone."). Per person, saved on the account:
//   alarms_on      true = their event reminders and/or reminders ring like an
//                  alarm clock: full screen, through silent mode
//   alarm_for      which ones: 'events', 'reminders' (empty = both)
//   alarm_asked_at when the one-time question was answered (AlarmAsk)
//   alarm_device   the phone that turned them on ("ios 27.2.1"), for support
//   alarm_speak    read it out loud: the phone says the reminder in its own
//                  voice, over and over, instead of only ringing (Nov 30 2026)
// The server marks those pushes as alarms (base44/shared/push.ts alarmsFor);
// the phone rings them (iPhone: AlarmKit, from the GenCareNotify extension;
// Android: AlarmRing + AlarmActivity). AlarmBridge is the app's side:
//   status()            -> { available, allowed, fullScreen, os }
//   requestPermission() -> { allowed }   (iPhone: Apple's "schedule alarms" question)
//   openSettings()      the phone's settings page for it

export const ALARM_KINDS = [
  { key: 'events', label: 'Event reminders', sub: 'An hour before and 10 minutes before' },
  { key: 'reminders', label: 'Reminders', sub: 'At their times, until someone marks them done' },
];
const ALL = ALARM_KINDS.map((k) => k.key);

/** What this person has chosen: { on, kinds }. */
export function alarmChoiceOf(me) {
  const kinds = Array.isArray(me?.alarm_for) && me.alarm_for.length ? me.alarm_for.filter((k) => ALL.includes(k)) : ALL;
  return { on: me?.alarms_on === true, kinds: kinds.length ? kinds : ALL, speak: me?.alarm_speak === true };
}

/**
 * Whether this phone can ring alarms, and what's in the way if not.
 *   why: '' (can) | 'web' | 'update' (an app build from before alarms) |
 *        'old-ios' (iPhone older than iOS 26) | 'denied' (turned off in the
 *        iPhone's Settings)
 *   fullScreen: Android only, false when "full screen notifications" is off
 *   (it still rings, as a banner, until that's allowed)
 */
export async function alarmStatus() {
  if (!isNativeApp()) return { can: false, why: 'web' };
  // The phone's plugins all arrive together, and every build has NotifyBridge:
  // once it's here, a build with alarms has AlarmBridge too (so an older
  // build isn't kept waiting for one that never comes).
  if (!plugin('AlarmBridge')) await waitForPlugin('NotifyBridge', 5000);
  const AB = plugin('AlarmBridge') || await waitForPlugin('AlarmBridge', 500);
  if (!AB?.status) return { can: false, why: 'update' };
  try {
    const s = await AB.status();
    if (!s?.available) return { can: false, why: isIPhoneApp() ? 'old-ios' : 'update', os: s?.os || '' };
    if (s.allowed === 'denied') return { can: false, why: 'denied', os: s.os || '' };
    return { can: true, why: '', allowed: s.allowed || '', fullScreen: s.fullScreen !== false, os: s.os || '' };
  } catch (e) {
    return { can: false, why: 'update' };
  }
}

// The one-time question, answered on this phone (in the welcome chat or
// AlarmAsk), so it isn't asked twice before the account catches up.
const ASKED_KEY = 'gencare_alarm_asked';
export const alarmAskedHere = () => { try { return localStorage.getItem(ASKED_KEY) === '1'; } catch { return false; } };
export const markAlarmAsked = () => { try { localStorage.setItem(ASKED_KEY, '1'); } catch { /* the account flag still holds */ } };
/** Whether to offer alarms to this person at all (they haven't answered). */
export const alarmUnanswered = (me) => !!me?.id && !me.alarm_asked_at && me.alarms_on !== true && !alarmAskedHere();

/** Ask the phone for permission where it needs one. True when alarms can ring. */
export async function allowAlarms() {
  const AB = plugin('AlarmBridge') || await waitForPlugin('AlarmBridge', 5000);
  if (!AB?.requestPermission) return false;
  try {
    const r = await AB.requestPermission();
    return !!r?.allowed;
  } catch (e) {
    return false;
  }
}

export async function openAlarmSettings() {
  const AB = plugin('AlarmBridge') || await waitForPlugin('AlarmBridge', 5000);
  try { await AB?.openSettings?.(); } catch (e) { /* nothing more to do */ }
}

/**
 * Turn alarms on (asking the phone first) or off, and save it on the account.
 * Returns { ok, why } — why is alarmStatus's, or 'denied' when the person said
 * no to the phone's question.
 */
export async function saveAlarms(on, kinds = ALL, how = '') {
  const now = new Date().toISOString();
  markAlarmAsked();
  if (!on) {
    track('action', 'alarms off', how);
    await base44.auth.updateMe({ alarms_on: false, alarm_asked_at: now });
    return { ok: true, why: '' };
  }
  const st = await alarmStatus();
  if (!st.can) return { ok: false, why: st.why };
  if (st.allowed !== 'authorized' && !(await allowAlarms())) {
    await base44.auth.updateMe({ alarm_asked_at: now }).catch(() => {});
    return { ok: false, why: 'denied' };
  }
  const list = ALL.filter((k) => kinds.includes(k));
  track('action', 'alarms on', `${how} ${list.join('+')}`.trim());
  await base44.auth.updateMe({
    alarms_on: true,
    alarm_for: list.length ? list : ALL,
    alarm_asked_at: now,
    alarm_device: `${phonePlatform()} ${st.os || ''}`.trim(),
  });
  return { ok: true, why: '', fullScreen: st.fullScreen };
}

/** Settings' "Ring a test alarm": a real alarm push to this person's phones. */
export async function ringTestAlarm() {
  const r = await base44.functions.invoke('notifyFamily', { kind: 'test_alarm' });
  return r?.data || r;
}

/** What to tell someone whose phone can't ring alarms. */
export function alarmBlockText(why, os = '') {
  if (why === 'web') return 'Set this up in the GenCare app on your phone.';
  if (why === 'update') return 'Update the GenCare app to use alarms.';
  if (why === 'old-ios') return `Alarms need iOS 26 or newer${os ? ` (this iPhone has iOS ${os})` : ''}. Update the iPhone in Settings, General, Software Update.`;
  if (why === 'denied') return isIPhoneApp()
    ? 'Alarms are turned off for GenCare in the iPhone\'s Settings. Tap Open Settings and allow them for GenCare.'
    : 'Notifications are turned off for GenCare on this phone, and alarms need them. Tap Open Settings and turn them on.';
  return '';
}
