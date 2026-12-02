import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlarmClock, Loader2, Settings as SettingsIcon } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/use-toast';
import { isAndroidApp } from '@/lib/phone';
import { plainError } from '@/lib/errors';
import { ALARM_KINDS, alarmChoiceOf, alarmStatus, saveAlarms, ringTestAlarm, openAlarmSettings, alarmBlockText } from '@/lib/alarms';
import { base44 } from '@/api/base44Client';

// Settings' "Ring like an alarm" card (lib/alarms.js): on or off for this
// person, which reminders ring, a test, and what's in the way when the phone
// can't ring them. Turning it on happens on the phone (it asks the phone
// first); off works anywhere.
export default function AlarmSettings({ me, remindersOn = true, onSaved }) {
  const [choice, setChoice] = useState(() => alarmChoiceOf(me));
  const [st, setSt] = useState(null); // alarmStatus()
  const [busy, setBusy] = useState('');

  useEffect(() => { setChoice(alarmChoiceOf(me)); }, [me?.alarms_on, me?.alarm_speak, (me?.alarm_for || []).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  // What the phone allows, and again on coming back from its settings.
  useEffect(() => {
    let live = true;
    const check = () => alarmStatus().then((s) => { if (live) setSt(s); });
    check();
    const back = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', back);
    return () => { live = false; document.removeEventListener('visibilitychange', back); };
  }, []);

  const turn = async (on) => {
    setBusy('switch');
    try {
      const r = await saveAlarms(on, choice.kinds, 'settings');
      if (r.ok) setChoice((c) => ({ ...c, on }));
      else {
        setSt(await alarmStatus());
        if (r.why === 'denied') toast({ title: 'Alarms not allowed', description: alarmBlockText('denied'), variant: 'destructive' });
      }
      onSaved?.();
    } catch (e) { toast({ title: 'Could not save', description: plainError(e), variant: 'destructive' }); }
    setBusy('');
  };

  const pick = async (key, yes) => {
    const kinds = yes ? [...new Set([...choice.kinds, key])] : choice.kinds.filter((k) => k !== key);
    if (!kinds.length) return; // one at least; turning both off is the switch
    setChoice((c) => ({ ...c, kinds }));
    try { await base44.auth.updateMe({ alarm_for: kinds }); onSaved?.(); } catch (e) { toast({ title: 'Could not save', description: plainError(e), variant: 'destructive' }); }
  };

  // Read it out loud (Anna, Nov 30 2026).
  const speak = async (yes) => {
    setChoice((c) => ({ ...c, speak: yes }));
    try { await base44.auth.updateMe({ alarm_speak: yes }); onSaved?.(); } catch (e) { setChoice((c) => ({ ...c, speak: !yes })); toast({ title: 'Could not save', description: plainError(e), variant: 'destructive' }); }
  };

  const test = async () => {
    setBusy('test');
    try {
      const d = await ringTestAlarm();
      if (d?.ok && d.recipients > 0) toast({ title: 'Ringing in a few seconds', description: 'Tap Got it to stop it.' });
      else toast({ title: 'No phone got it', description: d?.error || 'Allow notifications for GenCare on this phone first.', variant: 'destructive' });
    } catch (e) { toast({ title: 'Could not send', description: plainError(e), variant: 'destructive' }); }
    setBusy('');
  };

  // On the website with alarms already on (from their phone), nothing is in the way.
  const blocked = st && !st.can && !(st.why === 'web' && choice.on) ? st.why : '';
  const canTurnOn = st?.can;
  const showSwitchOn = choice.on;

  return (
    <div className="bg-card rounded-2xl border border-border/50 p-5 md:p-6" data-guide="alarm-settings">
      <div className="flex items-center gap-3">
        <div className="big-hide w-10 h-10 rounded-xl bg-red-500/10 flex items-center justify-center flex-shrink-0"><AlarmClock className="w-5 h-5 text-red-600 dark:text-red-400" /></div>
        <div className="flex-1 min-w-0">
          <h2 className="font-heading text-lg font-semibold"><label htmlFor="alarms-on">Ring like an alarm</label></h2>
          <p className="text-xs text-muted-foreground">Fills the screen and rings, even on silent, until you answer it. Everyone picks their own.</p>
        </div>
        {busy === 'switch' ? <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          : <Switch id="alarms-on" data-guide="alarm-switch" checked={showSwitchOn} disabled={!st || (!showSwitchOn && !canTurnOn)} onCheckedChange={(v) => turn(!!v)} />}
      </div>

      {blocked && (
        <div className="mt-3 rounded-xl bg-muted/60 p-3 text-sm space-y-2">
          <p>{alarmBlockText(blocked, st?.os)}</p>
          {blocked === 'denied' && <Button variant="outline" size="sm" className="gap-2" onClick={openAlarmSettings}><SettingsIcon className="w-4 h-4" /> Open Settings</Button>}
        </div>
      )}

      {showSwitchOn && (
        <div className="mt-4 space-y-3">
          <p className="text-sm font-medium">These ring like an alarm:</p>
          {ALARM_KINDS.map((k) => (
            <label key={k.key} className="flex items-start gap-3 cursor-pointer">
              <Checkbox className="mt-0.5 h-5 w-5" checked={choice.kinds.includes(k.key)} disabled={choice.kinds.length === 1 && choice.kinds.includes(k.key)} onCheckedChange={(v) => pick(k.key, !!v)} />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{k.label}</span>
                <span className="block text-xs text-muted-foreground">{k.sub}</span>
              </span>
            </label>
          ))}
          <label className="flex items-start gap-3 cursor-pointer pt-1 border-t border-border/50" data-guide="alarm-speak">
            <Checkbox className="mt-3.5 h-5 w-5" checked={choice.speak} onCheckedChange={(v) => speak(!!v)} />
            <span className="min-w-0 pt-3">
              <span className="block text-sm font-medium">Read it out loud</span>
              <span className="block text-xs text-muted-foreground">The phone says the reminder in its own voice, again and again, instead of only ringing.</span>
            </span>
          </label>
          <p className="text-xs text-muted-foreground">The 7 AM summary, family updates and messages stay regular notifications.</p>
          {!remindersOn && (
            <p className="text-sm rounded-xl bg-amber-500/10 text-amber-900 dark:text-amber-200 p-3">Alarms come with reminders. Turn on <b>Reminders before appointments</b> in <Link to="/family-settings" className="underline font-semibold">My Family</Link>, under Notifications.</p>
          )}
          {isAndroidApp() && st?.can && st.fullScreen === false && (
            <div className="rounded-xl bg-muted/60 p-3 text-sm space-y-2">
              <p>Right now an alarm rings with a banner at the top of the screen. To have it fill the screen, allow full screen notifications for GenCare.</p>
              <Button variant="outline" size="sm" className="gap-2" onClick={openAlarmSettings}><SettingsIcon className="w-4 h-4" /> Allow full screen</Button>
            </div>
          )}
          {st?.can && (
            <Button variant="outline" size="sm" onClick={test} disabled={busy === 'test'} className="gap-2 max-w-full h-auto min-h-9 whitespace-normal" data-guide="alarm-test">
              {busy === 'test' ? <Loader2 className="w-4 h-4 animate-spin" /> : <AlarmClock className="w-4 h-4" />} Ring a test alarm
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
