// One place that sends a push (OneSignal). Targets by external id = the
// person's email, the same hard rule as ADHDone: never player ids.
//
//   sendPush({ email, title, message, data })  -> { ok, recipients, error? }
//   pushFamily(db, familyId, { title, message, data, exceptUserId, need })
//      -> sends to every member of the family who wants that kind of push
//         (need = "reminders" | "family_events"), skipping exceptUserId.

export type PushData = Record<string, unknown>;

// Full-screen alarms (Anna, Nov 30 2026: "My mom keeps missing the
// notifications on her iPhone"). Someone who turned them on in Settings
// (User.alarms_on, per person) gets event reminders and/or reminders as an
// alarm that takes over the screen and rings through silent mode, like an
// alarm clock. The push carries `alarm` in its data; the phone rings it the
// moment it arrives, app open or not (iPhone: the GenCareNotify extension
// sets an AlarmKit alarm; Android: GenCareAlarms shows the alarm screen). A
// phone that can't ring it shows the push the usual way, sound and all.
//   kind    "event" (Got it) | "record" (Got it, Record) | "reminder" (Stop, Done)
//   key     the same for the same reminder at the same time, so it rings once
//   title, body  the push's own words; at  when it's meant to ring (ms)
//   reminderId, day, time  (reminders) what Done marks done; screen  (record) where Record opens
//   speak, say  (User.alarm_speak, Nov 30 2026) the phone reads `say` out loud
//               (the title when there's no `say`) instead of only ringing
export type AlarmKind = 'events' | 'reminders';
export function alarmsFor(u: any, kind: AlarmKind): boolean {
  if (u?.alarms_on !== true) return false;
  const kinds = Array.isArray(u.alarm_for) && u.alarm_for.length ? u.alarm_for : ['events', 'reminders'];
  return kinds.includes(kind);
}
/** The push's `alarm` for this person, or null when it shouldn't ring for them. */
export function alarmFor(u: any, kind: AlarmKind, a: PushData): PushData | null {
  if (!alarmsFor(u, kind)) return null;
  return u?.alarm_speak === true ? { ...a, speak: true } : a;
}

// sendAt: when to deliver it (OneSignal holds it until then); left out, or
// less than a minute away, it goes now.
export async function sendPush(opts: { email: string; title: string; message: string; data?: PushData; priority?: 'high' | 'normal'; sendAt?: number; alarm?: PushData | null }) {
  const appId = (Deno.env.get('ONESIGNAL_APP_ID') || '').trim();
  const rest = (Deno.env.get('ONESIGNAL_REST_API_KEY') || '').trim();
  if (!appId || !rest) return { ok: false, recipients: 0, error: 'OneSignal secrets missing' };
  if (!opts.email || !opts.title || !opts.message) return { ok: false, recipients: 0, error: 'email, title and message are required' };
  const payload: Record<string, unknown> = {
    app_id: appId,
    include_aliases: { external_id: [String(opts.email).toLowerCase().trim()] },
    target_channel: 'push',
    headings: { en: opts.title },
    contents: { en: opts.message },
    data: opts.data || {},
    small_icon: 'ic_stat_onesignal_default',
  };
  if (opts.priority === 'high') payload.priority = 10;
  if (opts.alarm) {
    // The iPhone's notification extension only runs when the push says so.
    // `at`: when it's meant to ring. A push that reaches the phone much later
    // (it was off) shows as a plain notification instead of ringing late.
    const at = opts.sendAt && opts.sendAt > Date.now() ? opts.sendAt : Date.now();
    const alarm: PushData = { title: opts.title, body: opts.message, at, ...opts.alarm };
    if (alarm.speak && !alarm.say) alarm.say = opts.title;
    payload.data = { ...(opts.data || {}), alarm };
    payload.mutable_content = true;
    payload.priority = 10;
  }
  if (opts.sendAt && opts.sendAt > Date.now() + 60_000) payload.send_after = new Date(opts.sendAt).toISOString();
  try {
    const res = await fetch('https://onesignal.com/api/v1/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Basic ${rest}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok || result?.errors) {
      const err = Array.isArray(result?.errors) ? result.errors[0] : JSON.stringify(result?.errors || result);
      return { ok: false, recipients: 0, error: String(err) };
    }
    return { ok: true, recipients: result?.recipients || 0, id: result?.id };
  } catch (e) {
    return { ok: false, recipients: 0, error: (e as Error).message };
  }
}

export async function familyUsers(db: any, familyId: string): Promise<any[]> {
  if (!familyId) return [];
  const rows = await db.User.filter({ family_id: familyId });
  return Array.isArray(rows) ? rows : [];
}

// 'announcements': everyone whose notifications are on, whatever their
// other choices (an announcement is meant for the whole family).
export function wantsPush(u: any, need: 'reminders' | 'family_events' | 'announcements'): boolean {
  if (!u?.email) return false;
  if (u.push_enabled === false) return false;
  if (need === 'reminders' && u.notify_reminders === false) return false;
  if (need === 'family_events' && u.notify_family_events === false) return false;
  return true;
}

export async function pushFamily(db: any, familyId: string, opts: { title: string; message: string; data?: PushData; exceptUserId?: string; onlyUserIds?: string[]; need: 'reminders' | 'family_events' | 'announcements'; priority?: 'high' | 'normal' }) {
  const users = await familyUsers(db, familyId);
  const sent: string[] = [];
  for (const u of users) {
    if (opts.exceptUserId && u.id === opts.exceptUserId) continue;
    if (opts.onlyUserIds && !opts.onlyUserIds.includes(u.id)) continue;
    if (!wantsPush(u, opts.need)) continue;
    const r = await sendPush({ email: u.email, title: opts.title, message: opts.message, data: opts.data, priority: opts.priority });
    if (r.ok) sent.push(u.id);
  }
  return sent;
}

// "Thu, Nov 6 at 2:00 PM" in the family's timezone.
export function whenText(date: string, time: string | undefined, tz: string | undefined, allDay = false): string {
  try {
    const zone = tz || 'America/Chicago';
    const [y, m, d] = String(date).split('-').map(Number);
    if (!y || !m || !d) return String(date || '');
    const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    const day = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(dt);
    if (allDay || !time) return day;
    const [hh, mm] = String(time).split(':').map(Number);
    const h12 = ((hh + 11) % 12) + 1;
    const ampm = hh >= 12 ? 'PM' : 'AM';
    void zone;
    return `${day} at ${h12}:${String(mm || 0).padStart(2, '0')} ${ampm}`;
  } catch (_) {
    return `${date} ${time || ''}`.trim();
  }
}
