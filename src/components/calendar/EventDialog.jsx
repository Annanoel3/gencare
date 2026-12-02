import React, { useEffect, useMemo, useRef, useState } from 'react';
import { format, parseISO, isValid } from 'date-fns';
import { Trash2, Users, Lock, Mic, Check, Sparkles, Loader2, Repeat, Copy, CircleStop, Palette } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { takesTime } from '@/utils/memberColors';
import { Checkbox } from '@/components/ui/checkbox';
import { useFamily, orderMembers } from '@/lib/family';
import { Link } from 'react-router-dom';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { isRecordable, categoryOf, CATEGORIES } from './EventRow';
import { usePluginPresent } from '@/components/shared/usePluginPresent';
import { EVENT_REPEATS, repeatLabel, parseRRule, monthlyWeekdayOf, monthlyWeekdayRule, weekOfMonth, weekFromEnd, monthlyBlanks, monthlyFromBlanks, sameBlanks } from '@/lib/occurrences';
import MonthlyBlanks from '@/components/shared/MonthlyBlanks';
import MissingNote from '@/components/shared/MissingNote';
import { shortNames } from '@/lib/names';
import { andList } from '@/lib/reminders';
import AddressField from '@/components/shared/AddressField';
import NotesField from '@/components/shared/NotesField';
import PhotoBatchRow from '@/components/calendar/PhotoBatchRow';
import { GrowingInput } from '@/components/ui/growing-input';

export { CATEGORIES };

const NONE = '__none__';

function Chip({ on, onClick, children }) {
  return (
    <button type="button" onClick={onClick} className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs border ${on ? 'bg-primary text-primary-foreground border-primary' : 'border-border'}`}>
      {on && <Check className="w-3 h-3" />}{children}
    </button>
  );
}

// A new event's sharing starts at the person's choice ("Who sees the events
// you add"); with "GenCare decides" it shows as its own chip until saved.
function blank(date, sharingDefault) {
  return {
    title: '', date: format(date || new Date(), 'yyyy-MM-dd'), time: nextHour(), end_time: '', all_day: false,
    category: 'Appointment', family_member_id: NONE, location: '', doctor_name: '', notes: '',
    reminder_minutes: 60, visibility: sharingDefault === 'auto' ? 'auto' : sharingDefault === 'private' ? 'private' : 'family',
    shared_with: [], end_date: '', recurrence: '', until: '',
  };
}

// A new event starts at the next full hour instead of an empty time box
// (Anna, Oct 29 2026); change it or switch on All day.
function nextHour() {
  const h = (new Date().getHours() + 1) % 24;
  return `${String(h).padStart(2, '0')}:00`;
}

const okClock = (t) => /^\d{2}:\d{2}$/.test(t || '');
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
// Minutes from midnight -> "HH:MM", no later than 11:59 PM.
const clockAt = (m) => { const x = Math.min(Math.max(m, 0), 23 * 60 + 59); return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
// Runs over several days (a phone event can): its end time can be earlier in the day than its start.
const multiDay = (f) => !!f.end_date && !!f.date && f.end_date > f.date;

const AUTOSAVE_MS = 700;
// What autosave compares (the timestamp changes on every build).
const saveKey = (d) => JSON.stringify({ ...d, last_changed_at: undefined });

// One dialog for adding and editing. `appt` null = new event. Editing saves
// on its own (onAutoSave) a moment after each change; a new event is added
// with the button (onSave), since half-typed events shouldn't reach anyone.
export default function EventDialog({ open, onClose, appt, defaultDate, members, onSave, onAutoSave, onDelete, saving, sharingDefault = '', prefill = null, onDuplicate }) {
  const [form, setForm] = useState(blank(defaultDate, sharingDefault));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showRepeat, setShowRepeat] = useState(false);
  // A repeat asks for its last day, or "Until I stop it" (it said "I don't know" until Nov 14 2026) (Anna, Oct 29 2026:
  // repeats used to go on forever). Not saved on its own: a repeat with no
  // last day is the "Until I stop it" one.
  const [noEnd, setNoEnd] = useState(false);
  const [stopped, setStopped] = useState('');
  // Which of sharing / who it's for / category the person picked themselves.
  const touched = useRef(new Set());
  const lastSaved = useRef('');
  const timer = useRef(null);
  const [saveState, setSaveState] = useState(''); // '' | 'saving' | 'saved' | 'error' | 'needs_title'
  // "Share with" shows as one line with Change until it's tapped; and the Add
  // button says what's missing instead of sitting grey (Anna, Nov 14 2026).
  const [shareOpen, setShareOpen] = useState(false);
  const [missing, setMissing] = useState(false);
  // "Add end time" (Anna, Nov 19 2026: a time range, as a little check box, on events and to-dos).
  const [showEnd, setShowEnd] = useState(false);
  const canRecord = usePluginPresent('RecorderBridge');
  const { me, members: accounts } = useFamily();
  const others = (accounts || []).filter((u) => u.id !== me?.id);
  // Names that tell people apart ("David C.", "David (Son)"; lib/names).
  const memberNames = shortNames(members || []);
  const accountNames = shortNames(others);
  const sharedNames = (form.shared_with || []).map((id) => accountNames.get(id)).filter(Boolean);
  const shareWords = form.visibility === 'private' ? 'Only me'
    : form.visibility === 'auto' ? 'Let GenCare decide'
    : form.visibility === 'some' && sharedNames.length ? `Me and ${andList(sharedNames)}`
    : 'Everyone in the family';
  // Picked every other person one by one: that's the whole family.
  const everyone = (f) => others.length > 0 && others.every((u) => (f.shared_with || []).includes(u.id));
  const editing = !!appt?.id;
  const fromPhone = appt?.source === 'phone';

  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    setShowRepeat(false);
    setShareOpen(false);
    setMissing(false);
    setMoved(''); setAnchor(''); setChosen(null); setAskMonthly(false);
    setNoEnd(!!appt?.recurrence && !untilOf(appt.recurrence));
    setStopped('');
    setShowEnd(!!(appt ? appt.end_time : prefill?.end_time));
    touched.current = new Set();
    setSaveState('');
    clearTimeout(timer.current);
    if (appt) {
      const loaded = {
        ...blank(defaultDate, sharingDefault),
        ...appt,
        category: categoryOf(appt) || 'Other',
        family_member_id: appt.family_member_id || NONE,
        reminder_minutes: typeof appt.reminder_minutes === 'number' ? appt.reminder_minutes : 60,
        visibility: appt.visibility || 'family',
        shared_with: Array.isArray(appt.shared_with) ? appt.shared_with : [],
        time: appt.time || '',
        end_time: appt.end_time || '',
        end_date: appt.end_date || '',
        recurrence: baseRule(appt.recurrence),
        until: untilOf(appt.recurrence),
      };
      setForm(loaded);
      lastSaved.current = saveKey(buildData(loaded));
    } else {
      // A copy of another event starts with its details; just pick the day.
      const { copyOf: _c, ...copied } = prefill || {};
      setForm({ ...blank(defaultDate, sharingDefault), ...copied });
    }
    // Keyed on the event's id and the day, not the objects: the page behind
    // re-renders after every autosave, and resetting the form then wiped what
    // was being typed (Anna, Oct 29 2026: the place field cleared itself).
  }, [open, appt?.id, defaultDate ? format(defaultDate, 'yyyy-MM-dd') : '', prefill]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const pick = (field, fn) => { touched.current.add(field); fn(); };
  // A new start keeps the end the same length after it.
  const changeStart = (v) => setForm((f) => {
    if (!okClock(v) || !okClock(f.time) || !okClock(f.end_time) || multiDay(f) || f.end_time <= f.time) return { ...f, time: v };
    return { ...f, time: v, end_time: clockAt(mins(v) + mins(f.end_time) - mins(f.time)) };
  });
  const toggleEnd = (on) => {
    setShowEnd(on);
    if (!on) set('end_time', '');
    else if (!okClock(form.end_time) && okClock(form.time)) set('end_time', clockAt(mins(form.time) + 60));
  };
  // An end that's not after the start (the same day): said right under it.
  const endWrong = showEnd && !form.all_day && !multiDay(form) && !(okClock(form.end_time) && okClock(form.time) && form.end_time > form.time);
  // In color or plain: the person's own pick once there is one, otherwise what
  // the calendar works out from the event as it stands in the form.
  const shownColored = touched.current.has('colored') || typeof appt?.colored === 'boolean'
    ? !!form.colored
    : takesTime({ ...appt, category: form.category, family_member_id: form.family_member_id === NONE ? '' : form.family_member_id }, members);
  const repeating =!!form.recurrence && form.recurrence !== '__none__';
  // The repeat choices (Anna, Nov 14 2026): one "Every month", and with it
  // "The [14th] [day] of every month" / "The [second] [Tuesday] of every
  // month" to pick which (components/shared/MonthlyBlanks.jsx).
  const repeatChoices = useMemo(() => {
    const d = form.date ? parseISO(form.date) : null;
    const ok = d && isValid(d);
    return EVENT_REPEATS.map((r) => (ok && r.value === 'RRULE:FREQ=YEARLY' ? { ...r, label: `Every year on ${format(d, 'MMM d')}` } : r));
  }, [form.date]);
  const saved = monthlyBlanks(form.recurrence, form.date);
  // What was picked stays on screen ("Third day" isn't turned into "3rd").
  const [chosen, setChosen] = useState(null);
  const blanks = saved && chosen?.second === 'day' && chosen.first.startsWith('n') && sameBlanks(chosen, saved) ? chosen : saved;
  const repeatValue = saved ? 'RRULE:FREQ=MONTHLY' : (form.recurrence || '__none__');
  const [moved, setMoved] = useState('');
  // Picks look for the first day from the day it had before any of them, so
  // trying a few doesn't walk the day months ahead.
  const [anchor, setAnchor] = useState('');
  // Picking "Every month" pops the blanks up right away.
  const [askMonthly, setAskMonthly] = useState(false);
  // A new day keeps the monthly pick matching it: the second Tuesday stays
  // "the nth weekday" of the new day; the last day stays it only on a last day.
  const changeDate = (v) => {
    setMoved(''); setAnchor(''); setChosen(null);
    setForm((f) => {
      const d = v ? parseISO(v) : null;
      if (!d || !isValid(d)) return { ...f, date: v };
      const was = monthlyWeekdayOf(f.recurrence);
      if (was) {
        const n = was.n === -1 && weekFromEnd(d) === 1 ? -1 : weekOfMonth(d) <= 4 ? weekOfMonth(d) : -1;
        return { ...f, date: v, recurrence: monthlyWeekdayRule(d.getDay(), n) };
      }
      const b = monthlyBlanks(f.recurrence, f.date);
      const lastDay = d.getDate() === new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      if (b?.first === 'last' && b.second === 'day' && !lastDay) return { ...f, date: v, recurrence: 'RRULE:FREQ=MONTHLY' };
      return { ...f, date: v };
    });
  };
  // Filling in the blanks moves the day to the first one from the day it has.
  const changeBlanks = (first, second) => {
    const from = anchor || form.date || format(new Date(), 'yyyy-MM-dd');
    if (!anchor) setAnchor(from);
    const m = monthlyFromBlanks(first, second, from);
    setChosen({ first, second });
    setMoved(m.date !== from ? m.date : '');
    setForm((f) => ({ ...f, recurrence: m.rule, date: m.date }));
  };
  const needsEnd = repeating && !form.until && !noEnd;
  // What Add still needs, said in words (shown after Add is tapped, gone once it's filled in).
  const whyMissing = !form.title.trim() ? 'Add a title first (under What).'
    : !form.date ? 'Pick a day first.'
    : endWrong ? 'Pick an end time after the start time, or untick Add end time.'
    : needsEnd ? "Pick the last day it repeats, or tick Until I stop it."
    : '';
  // "Stop repeating": the days up to today stay; nothing after. One that
  // hasn't started yet just becomes a one-time event on its first day.
  const stopRepeating = () => {
    const today = format(new Date(), 'yyyy-MM-dd');
    if (form.date >= today) { setForm((f) => ({ ...f, recurrence: '', until: '' })); setShowRepeat(false); setStopped('one'); }
    else { set('until', today); setStopped('today'); }
    setNoEnd(false);
  };

  // The fields to save, from the form.
  function buildData(f) {
    const member = members.find((m) => m.id === f.family_member_id);
    const data = {
      title: f.title.trim(),
      date: f.date,
      time: f.all_day ? '' : f.time,
      // "Add end time" (back Nov 19 2026): kept while it's after the start, or
      // on a later day for an event that runs over several days.
      end_time: f.all_day || !okClock(f.end_time) || (!multiDay(f) && f.time && f.end_time <= f.time) ? '' : f.end_time,
      all_day: !!f.all_day,
      category: f.category,
      family_member_id: member ? member.id : '',
      family_member_name: member ? member.name : '',
      location: f.location || '',
      doctor_name: f.doctor_name || '',
      notes: f.notes || '',
      reminder_minutes: Number(f.reminder_minutes),
      end_date: f.end_date && f.end_date > f.date ? f.end_date : '',
      recurrence: withUntil(f.recurrence, f.until),
      // "GenCare decides" is saved as Only me until it's decided.
      visibility: f.visibility === 'private' || f.visibility === 'auto' ? 'private' : f.visibility === 'some' && !everyone(f) ? 'some' : 'family',
      shared_with: f.visibility === 'some' && !everyone(f) ? (f.shared_with || []).filter((id) => others.some((u) => u.id === id)) : [],
      last_changed_at: new Date().toISOString(),
    };
    // Show in color: saved only once the person has picked it (until then the
    // calendar works it out: takesTime).
    if (appt?.id && (touched.current.has('colored') || typeof appt.colored === 'boolean')) data.colored = !!f.colored;
    // What GenCare filled in stays marked as its own until the person changes it.
    if (appt?.id) {
      const legacyPrivateImport = !Array.isArray(appt.auto_set) && appt.source === 'phone' && (appt.visibility || 'private') === 'private';
      const base = Array.isArray(appt.auto_set) ? appt.auto_set : legacyPrivateImport ? ['visibility'] : null;
      if (base) data.auto_set = base.filter((k) => !touched.current.has(k));
      else if (touched.current.size) data.auto_set = [];
    }
    return data;
  }

  const submit = () => {
    if (whyMissing) { setMissing(true); return; }
    const data = buildData(form);
    // What the person left for GenCare to fill in after it's added.
    const left = {
      visibility: !touched.current.has('visibility') && form.visibility === 'auto',
      member: !touched.current.has('member') && form.family_member_id === NONE,
      category: !touched.current.has('category'),
    };
    data.auto_set = [left.visibility && 'visibility', left.category && 'category'].filter(Boolean);
    onSave(data, left);
  };

  // Editing: save a moment after each change.
  const saveNow = () => {
    clearTimeout(timer.current);
    if (!appt?.id || !onAutoSave) return Promise.resolve();
    if (!form.title.trim() || !form.date) { setSaveState('needs_title'); return Promise.resolve(); }
    const data = buildData(form);
    const key = saveKey(data);
    if (key === lastSaved.current) return Promise.resolve();
    lastSaved.current = key;
    setSaveState('saving');
    return Promise.resolve(onAutoSave(data))
      .then(() => setSaveState('saved'))
      .catch(() => { lastSaved.current = ''; setSaveState('error'); });
  };
  useEffect(() => {
    if (!open || !appt?.id) return undefined;
    clearTimeout(timer.current);
    timer.current = setTimeout(saveNow, AUTOSAVE_MS);
    return () => clearTimeout(timer.current);
  }, [form]); // eslint-disable-line react-hooks/exhaustive-deps

  // Closing saves anything still waiting.
  const close = async () => { if (appt?.id) await saveNow(); onClose(); };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent className="sm:max-w-lg max-h-[calc(100dvh-1.5rem)] overflow-y-auto">
        <DialogHeader><DialogTitle className="font-heading text-xl">{editing ? 'Event' : prefill?.copyOf ? 'Copy event' : 'New event'}</DialogTitle></DialogHeader>
        <div className="space-y-4 mt-2">
          {!editing && prefill?.copyOf && (
            <p className="text-xs text-muted-foreground bg-muted rounded-lg p-2">A copy of “{prefill.copyOf}”. Change the day (and anything else), then tap Add.</p>
          )}
          {editing && appt?.family_sees && (
            <p className="text-xs text-muted-foreground bg-muted rounded-lg p-2 flex gap-1.5">
              <Lock className="w-3.5 h-3.5 flex-shrink-0 mt-px" /> <span>Only you see the details here. Your family just sees "{appt.family_sees}".</span>
            </p>
          )}
          {fromPhone && (
            <p className="text-xs text-muted-foreground bg-muted rounded-lg p-2">
              From {appt.created_by_name ? `${appt.created_by_name.split(' ')[0]}'s` : 'a'} phone calendar. Changes made on the phone show up here. Who it's for, who sees it, and a time, repeat, place or notes changed here stay, unless they're changed on the phone later.
            </p>
          )}
          <div><Label>What *</Label><GrowingInput data-guide="event-what" value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Soccer practice" className="mt-1" /></div>

          <div data-guide="event-when">
            <Label>When</Label>
            <div className="flex flex-wrap gap-3 mt-1">
              <Input data-guide="event-day" type="date" value={form.date} onChange={(e) => changeDate(e.target.value)} aria-label="Day" className="flex-1 min-w-[9.5rem]" />
              {!form.all_day ? <Input data-guide="event-time" type="time" value={form.time} onChange={(e) => changeStart(e.target.value)} aria-label={showEnd ? 'Starts' : 'Time'} className="flex-1 min-w-[8rem]" /> : <span className="flex-1 min-w-[8rem]" />}
            </div>
            {!form.all_day && (
              <>
                <label className="flex items-center gap-2 text-sm mt-2 w-fit">
                  <Checkbox checked={showEnd} onCheckedChange={(v) => toggleEnd(!!v)} /> Add end time
                </label>
                {showEnd && (
                  <div className="flex items-center gap-3 mt-2">
                    <Label htmlFor="event-end" className="text-sm font-normal text-muted-foreground w-10">Ends</Label>
                    <Input id="event-end" type="time" value={form.end_time || ''} onChange={(e) => set('end_time', e.target.value)} className="flex-1" aria-label="Ends" />
                  </div>
                )}
                {multiDay(form) && showEnd && <p className="text-xs text-muted-foreground mt-1">Ends {format(parseISO(form.end_date), 'EEE, MMM d')}.</p>}
                {endWrong && editing && <p className="text-xs text-destructive mt-1">Pick an end time after the start time, or untick Add end time.</p>}
              </>
            )}
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mt-2">
              <label className="flex items-center gap-2 text-sm whitespace-nowrap"><Switch checked={!!form.all_day} onCheckedChange={(v) => set('all_day', v)} /> All day</label>
              {/* A phone event's repeat can be changed here too (Anna, Nov 14 2026); phoneCalendar keeps it until the phone's changes. */}
              {repeating || showRepeat ? (
                  <div className="flex items-center gap-1 min-w-0 max-w-full">
                    <Repeat className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                    <Select value={repeatValue} onValueChange={(v) => { if (v === repeatValue) return; if (!repeating) { setNoEnd(false); set('until', ''); } setMoved(''); setAnchor(''); setChosen(null); set('recurrence', v === '__none__' ? '' : v); if (v === '__none__') setShowRepeat(false); setAskMonthly(v === 'RRULE:FREQ=MONTHLY'); }}>
                      <SelectTrigger className="h-9 text-sm w-auto max-w-full gap-1 border-none shadow-none px-1 text-left"><SelectValue placeholder="Doesn't repeat" /></SelectTrigger>
                      <SelectContent>
                        {repeatChoices.map((r) => <SelectItem key={r.value || 'none'} value={r.value || '__none__'}>{r.label}</SelectItem>)}
                        {/* A repeat that isn't one of the choices ("every Wednesday") still shows. */}
                        {repeating && !repeatChoices.some((r) => r.value === repeatValue) && <SelectItem value={form.recurrence}>{repeatLabel(form.recurrence)}</SelectItem>}
                      </SelectContent>
                    </Select>
                  </div>
                ) : <button type="button" onClick={() => setShowRepeat(true)} className="text-sm font-medium text-primary flex items-center gap-1.5 py-1"><Repeat className="w-4 h-4" /> Repeat</button>}
            </div>
            {blanks && (
              <MonthlyBlanks first={blanks.first} second={blanks.second} onChange={changeBlanks} autoOpen={askMonthly} onOpened={() => setAskMonthly(false)}
                note={moved ? `The day is now ${format(parseISO(moved), 'EEE, MMM d')}, the first one.` : ''} />
            )}
            {repeating && (
              <div className={`mt-2 rounded-xl border p-3 ${needsEnd ? 'border-primary/40 bg-primary/5' : 'border-border/60 bg-muted/40'}`}>
                <Label className="text-xs">Last day it repeats</Label>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-1">
                  <Input type="date" value={form.until || ''} min={form.date || undefined} disabled={noEnd}
                    onChange={(e) => { set('until', e.target.value); if (e.target.value) setNoEnd(false); }} className="h-9 flex-1 min-w-[9.5rem]" aria-label="Last day it repeats" />
                  <label className="flex items-center gap-2 text-sm whitespace-nowrap">
                    <Checkbox checked={noEnd} onCheckedChange={(v) => { setNoEnd(!!v); if (v) set('until', ''); }} /> Until I stop it
                  </label>
                </div>
                {needsEnd && <p className="text-xs text-muted-foreground mt-1.5">Pick its last day, or tick Until I stop it.</p>}
                {editing && !!appt?.recurrence && !stopped && (
                  <Button type="button" variant="outline" size="sm" onClick={stopRepeating} className="mt-2.5 gap-1.5">
                    <CircleStop className="w-4 h-4" /> Stop repeating
                  </Button>
                )}
              </div>
            )}
            {stopped && <p className="text-xs text-primary mt-2">{stopped === 'one' ? "It won't repeat. It's now just the one day." : "It won't repeat after today. Earlier days stay on the calendar."}</p>}
          </div>

          <div>
            <Label>Who it's for</Label>
            <div className="flex flex-wrap gap-2 mt-1.5" data-guide="event-who">
              {orderMembers(members, me?.id).map((m) => (
                <Chip key={m.id} on={form.family_member_id === m.id} onClick={() => pick('member', () => set('family_member_id', form.family_member_id === m.id ? NONE : m.id))}>{memberNames.get(m.id) || (m.name || '').split(' ')[0]}</Chip>
              ))}
            </div>
          </div>

          <div>
            {/* Who sees it, as one line with Change (it was a second row of name chips right under Who). */}
            <Label>Share with</Label>
            {!shareOpen ? (
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-border/60 bg-muted/40 pl-3 pr-2 py-2">
                <span className="flex items-center gap-2 text-sm min-w-0 flex-1 basis-[12rem]">
                  {form.visibility === 'private' ? <Lock className="w-4 h-4 flex-shrink-0 text-muted-foreground" />
                    : form.visibility === 'auto' ? <Sparkles className="w-4 h-4 flex-shrink-0 text-muted-foreground" />
                    : <Users className="w-4 h-4 flex-shrink-0 text-muted-foreground" />}
                  <span className="min-w-0">
                    <span className="block">{shareWords}</span>
                    {form.visibility === 'auto' && <span className="block text-xs text-muted-foreground mt-0.5">Shared if it takes up your time. Kept with you if it doesn't.</span>}
                  </span>
                </span>
                <Button type="button" variant="outline" size="sm" onClick={() => setShareOpen(true)} className="flex-shrink-0 rounded-lg bg-card">Change</Button>
              </div>
            ) : (
            <div className="flex flex-wrap gap-2 mt-1.5">
              {!editing && sharingDefault === 'auto' && (
                <Chip on={form.visibility === 'auto'} onClick={() => set('visibility', 'auto')}><Sparkles className="w-3 h-3" /> Let GenCare decide</Chip>
              )}
              <Chip on={form.visibility === 'family'} onClick={() => pick('visibility', () => set('visibility', 'family'))}>Whole family</Chip>
              <Chip on={form.visibility === 'private'} onClick={() => pick('visibility', () => set('visibility', 'private'))}><Lock className="w-3 h-3" /> Only me</Chip>
              {others.map((u) => {
                const on = form.visibility === 'some' && (form.shared_with || []).includes(u.id);
                return (
                  <Chip key={u.id} on={on} onClick={() => {
                    touched.current.add('visibility');
                    const cur = form.visibility === 'some' ? (form.shared_with || []) : [];
                    const next = cur.includes(u.id) ? cur.filter((x) => x !== u.id) : [...cur, u.id];
                    // Everyone picked one by one is the whole family, so people who
                    // join later see it too (a list would leave them out).
                    const all = others.length > 0 && others.every((o) => next.includes(o.id));
                    setForm((f) => ({ ...f, visibility: all ? 'family' : next.length ? 'some' : 'private', shared_with: all ? [] : next }));
                  }}>{accountNames.get(u.id) || '?'}</Chip>
                );
              })}
            </div>
            )}
          </div>

          {editing && form.visibility !== 'private' && (
            // A way to fix it when the calendar shows something in color or as
            // plain text wrongly (Anna, Oct 30 2026; Nov 17 2026: in color is
            // for whatever takes someone's time). Only-you events are always gray.
            <label className="flex items-center justify-between gap-3 rounded-xl border border-border/60 p-3">
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-medium"><Palette className="w-4 h-4 text-primary" /> Show in color</span>
                <span className="block text-xs text-muted-foreground mt-0.5">
                  {shownColored ? "It takes someone's time, so it's in their color on the calendar." : "Plain text on the calendar, for things that take nobody's time, like a cleaner's visit."}
                </span>
              </span>
              <Switch checked={shownColored} onCheckedChange={(v) => {
                pick('colored', () => set('colored', !!v));
                // The same event from someone else's calendar, shown as one, follows along.
                for (const id of appt?.merged_ids || []) base44.entities.Appointment.update(id, { colored: !!v }).catch(() => {});
              }} aria-label="Show in color" />
            </label>
          )}

          <div><Label>Where</Label><AddressField value={form.location} onChange={(v) => set('location', v)} className="mt-1" /></div>
          <NotesField value={form.notes} onChange={(v) => set('notes', v)} resetKey={`${open}${appt?.id || ''}${prefill ? 'copy' : ''}`} />

          {editing && canRecord && isRecordable(form) && (
            <Link to={`/notes?appointment=${appt.id}`} className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 dark:bg-red-900/30 dark:border-red-800 p-3 text-sm font-medium text-red-700 dark:text-red-200">
              <Mic className="w-4 h-4" /> {appt.notes_record_id && !appt.recurrence ? 'Open the notes from this visit' : 'Record notes at this visit'}
            </Link>
          )}

          {editing && appt?.import_id && (
            <PhotoBatchRow appt={appt} beforeRemove={() => clearTimeout(timer.current)} onDone={onClose} />
          )}

          {editing && onDuplicate && (
            <Button type="button" variant="outline" className="w-full gap-2 rounded-xl" onClick={async () => { await saveNow(); onDuplicate(copyOf(form)); }}>
              <Copy className="w-4 h-4" /> Copy to another day
            </Button>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            {editing ? (
              <Button variant="ghost" size="sm" className="text-destructive gap-1" onClick={() => setConfirmDelete(true)} disabled={saving}><Trash2 className="w-4 h-4" /> Delete</Button>
            ) : <span />}
            {editing ? (
              <div className="flex items-center gap-3 ml-auto">
                <span className="text-xs text-muted-foreground" aria-live="polite">
                  {saveState === 'saving' ? <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Saving</span>
                    : saveState === 'saved' ? <span className="inline-flex items-center gap-1"><Check className="w-3 h-3" /> Saved</span>
                    : saveState === 'error' ? <span className="text-destructive">Not saved, check your connection</span>
                    : saveState === 'needs_title' ? <span className="text-destructive">Add a title to save</span>
                    : 'Changes save on their own'}
                </span>
                <Button onClick={close}>Done</Button>
              </div>
            ) : (
              <div className="flex flex-col items-end gap-1.5 ml-auto">
                <div className="flex gap-2">
                  <Button variant="outline" onClick={onClose}>Cancel</Button>
                  <Button onClick={submit} disabled={saving} data-guide="event-add">
                    {saving ? 'Saving…' : 'Add'}
                  </Button>
                </div>
                <MissingNote text={missing ? whyMissing : ''} />
              </div>
            )}
          </div>
        </div>
      </DialogContent>
      {/* The same Delete / Keep it box as reminders and posts (Anna, Nov 14 2026: Delete used to turn
          into "Yes, delete it" in the same spot, so a double tap deleted it). */}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {appt?.title ? `"${appt.title}"` : 'this event'}?</AlertDialogTitle>
            <AlertDialogDescription>
              {appt?.recurrence ? 'Every time it repeats goes too. To keep the days already past, tap Stop repeating instead. ' : ''}
              {appt?.visibility === 'private' ? '' : "It comes off the family's calendar too. "}
              {fromPhone ? "It stays on the phone calendar it came from, but it won't come back to GenCare. " : ''}
              This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => { clearTimeout(timer.current); onDelete(appt); }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}

// The repeat choice without its UNTIL, so the select can show it.
function baseRule(rule) {
  if (!rule) return '';
  const r = parseRRule(rule);
  if (!r) return '';
  const known = EVENT_REPEATS.find((o) => o.value && parseRRule(o.value) && sameRule(parseRRule(o.value), r));
  return known ? known.value : String(rule).replace(/;UNTIL=[^;]*/i, '');
}
function sameRule(a, b) {
  const days = (r) => r.days.map((d) => `${d.n}${d.wd}`).sort().join();
  return a.freq === b.freq && a.interval === b.interval && days(a) === days(b) && !a.monthdays.length && !b.monthdays.length && !a.months.length && !b.months.length && !a.setpos.length && !b.setpos.length;
}
function untilOf(rule) {
  const r = parseRRule(rule);
  return r?.until ? format(r.until, 'yyyy-MM-dd') : '';
}
function withUntil(rule, until) {
  if (!rule || rule === '__none__') return '';
  const base = String(rule).replace(/;UNTIL=[^;]*/i, '');
  return until ? `${base};UNTIL=${until.replace(/-/g, '')}` : base;
}

// "Copy to another day" (Anna, Oct 29 2026): the same event's details, as a
// new one-time event; the person picks the new day.
function copyOf(f) {
  return {
    copyOf: f.title,
    title: f.title, date: f.date, time: f.time, end_time: f.end_time, all_day: !!f.all_day,
    family_member_id: f.family_member_id, location: f.location || '', notes: f.notes || '', doctor_name: f.doctor_name || '',
    category: f.category, reminder_minutes: f.reminder_minutes,
    visibility: f.visibility === 'auto' ? 'family' : f.visibility, shared_with: Array.isArray(f.shared_with) ? f.shared_with : [],
    recurrence: '', until: '', end_date: '',
  };
}
