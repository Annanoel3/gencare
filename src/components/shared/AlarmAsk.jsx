import React, { useEffect, useState } from 'react';
import { AlarmClock, Loader2, Settings as SettingsIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { base44 } from '@/api/base44Client';
import { waitForWelcome } from '@/lib/welcome';
import { tourStillToCome, TOUR_CLOSED_EVENT } from '@/components/onboarding/AppTour';
import { aiConsentNow, onAiConsent } from '@/lib/aiConsent';
import { plugin, waitForPlugin } from '@/lib/phone';
import { alarmStatus, saveAlarms, openAlarmSettings, alarmBlockText, alarmUnanswered, alarmAskedHere, markAlarmAsked } from '@/lib/alarms';
import { track } from '@/lib/activity';

// The one-time "Ring like an alarm?" question (Anna, Nov 30 2026), on a phone
// that can ring alarms, for someone who hasn't answered it (alarm_asked_at).
// New accounts answer it in the welcome chat (WelcomeChat's alarm question);
// this is for everyone who was already using GenCare, or skipped past it.
// It waits its turn: after the welcome chat, the tour and the OpenAI
// question, and never on top of another box. Settings (right under Big text
// mode) can change it later.


const afterTour = (me) => new Promise((resolve) => {
  if (!tourStillToCome(me)) { resolve(); return; }
  window.addEventListener(TOUR_CLOSED_EVENT, () => resolve(), { once: true });
});
const afterAi = () => new Promise((resolve) => {
  if (aiConsentNow()) { resolve(); return; }
  const off = onAiConsent((v) => { if (v) { off(); resolve(); } });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// No other box open (the tour is a dialog too).
const screenClear = () => !document.querySelector('[role="dialog"], [role="alertdialog"]');

export default function AlarmAsk({ user: me }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [blocked, setBlocked] = useState(''); // after Yes: why it couldn't be turned on

  useEffect(() => {
    if (!alarmUnanswered(me) || me.push_enabled === false) return undefined;
    let live = true;
    (async () => {
      const st = await alarmStatus();
      if (!st.can) return; // the website, an older build or iOS: nothing to offer
      // Alarms ride on notifications; until those are allowed, there's nothing to ring.
      const NB = plugin('NotifyBridge') || await waitForPlugin('NotifyBridge', 6000);
      try { const p = await NB?.getPermissionState?.(); if (p && !p.granted) return; } catch { /* ask anyway */ }
      await waitForWelcome();
      await afterTour(me);
      await afterAi();
      await sleep(2500);
      for (let i = 0; live && i < 60 && !screenClear(); i += 1) await sleep(2000);
      // Answered in the welcome chat meanwhile: nothing more to ask.
      if (live && screenClear() && !alarmAskedHere()) { setOpen(true); track('screen', 'alarm question'); }
    })();
    return () => { live = false; };
  }, [me?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const answer = async (yes) => {
    setBusy(yes ? 'yes' : 'no');
    markAlarmAsked();
    try {
      if (yes) {
        const r = await saveAlarms(true, ['events', 'reminders'], 'first time');
        if (!r.ok) { setBlocked(r.why || 'denied'); setBusy(''); return; }
      } else {
        track('action', 'alarms not now', 'first time');
        await base44.auth.updateMe({ alarm_asked_at: new Date().toISOString() });
      }
    } catch { /* Settings has it */ }
    setBusy('');
    setOpen(false);
  };

  if (!open) return null;
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) { if (blocked) setOpen(false); else answer(false); } }}>
      <DialogContent className="max-w-md w-[calc(100vw-2rem)] rounded-2xl [&>button]:hidden" onInteractOutside={(e) => e.preventDefault()}>
        <div className="flex flex-col items-center text-center pt-1">
          <div className="w-14 h-14 rounded-2xl bg-red-500/10 flex items-center justify-center mb-3"><AlarmClock className="w-7 h-7 text-red-600 dark:text-red-400" aria-hidden="true" /></div>
          <DialogTitle className="font-heading text-2xl">{blocked ? 'Alarms are turned off' : 'Ring like an alarm?'}</DialogTitle>
          <DialogDescription asChild>
            <div className="text-base leading-relaxed text-foreground/85 mt-2 space-y-3">
              {blocked ? (
                <p>{alarmBlockText(blocked)}</p>
              ) : (
                <>
                  <p>So you don't miss them, GenCare can ring like an alarm clock for event reminders and reminders.</p>
                  <p>It fills the screen and rings, even on silent, until you answer it.</p>
                </>
              )}
            </div>
          </DialogDescription>
        </div>
        {blocked ? (
          <div className="flex flex-col gap-2">
            {blocked === 'denied' && <Button className="h-12 text-base gap-2" onClick={() => { openAlarmSettings(); setOpen(false); }}><SettingsIcon className="w-5 h-5" /> Open Settings</Button>}
            <Button variant="outline" className="h-12 text-base" onClick={() => setOpen(false)}>Close</Button>
          </div>
        ) : (
          <>
            <p className="text-sm text-muted-foreground text-center">The 7 AM summary and family updates stay regular notifications. You can change this any time in <b>Settings</b>.</p>
            <div className="flex gap-2">
              <Button variant="outline" className="h-12 flex-1 text-base" disabled={!!busy} onClick={() => answer(false)}>Not now</Button>
              <Button className="h-12 flex-[2] text-base gap-2" disabled={!!busy} onClick={() => answer(true)}>
                {busy === 'yes' && <Loader2 className="w-4 h-4 animate-spin" />} Yes, ring
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
