import React, { useState } from 'react';
import { format, parseISO, isValid } from 'date-fns';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { ArrowLeft, BellRing, School, Edit, Save, X, LayoutDashboard, StickyNote } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import CareFeed from '@/components/dashboard/CareFeed';
import RecentRecordings from '@/components/notes/RecentRecordings';
import VaultSection from '@/components/carelog/VaultSection';
import PhoneActions from '@/components/shared/PhoneActions';
import MemberColorPicker from '@/components/family/MemberColorPicker';
import { getMemberColorClass, isPet, takenColors } from '@/utils/memberColors';
import { frequencyLabel, fmtClock, forIds } from '@/lib/reminders';
import CaredForSwitch, { caredForShown } from '@/components/family/CaredForSwitch';
import { toast } from '@/components/ui/use-toast';
import { track } from '@/lib/activity';
import InviteModal from '@/components/family/InviteModal';
import { useFamily, relationshipLabel, RELATIONSHIPS } from '@/lib/family';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const TAB_LABELS = { overview: 'Overview', info: 'Info', school: 'School', reminders: 'Reminders' };

export default function FamilyMemberDetail() {
  const { id } = useParams();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({});
  const [inviteOpen, setInviteOpen] = useState(false);
  const { me } = useFamily();
  const queryClient = useQueryClient();

  const { data: member, isLoading } = useQuery({
    queryKey: ['familyMember', id],
    queryFn: async () => {
      const members = await base44.entities.FamilyMember.filter({ id });
      return members[0];
    },
  });

  const { data: reminders = [] } = useQuery({
    queryKey: ['memberReminders', id],
    // Reminders for them, also ones for them and others (family_member_ids).
    queryFn: async () => ((await base44.entities.Medication.list('-created_date', 500)) || []).filter((m) => forIds(m).includes(id)),
  });


  const { data: members = [] } = useQuery({
    queryKey: ['familyMembers'],
    queryFn: () => base44.entities.FamilyMember.list('-created_date'),
  });

  const updateMutation = useMutation({
    mutationFn: (data) => base44.entities.FamilyMember.update(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['familyMember', id] });
      queryClient.invalidateQueries({ queryKey: ['familyMembers'] });
      setEditing(false);
    },
  });

  const setCaredFor = async (v) => {
    const before = member?.cared_for;
    queryClient.setQueryData(['familyMember', id], (m) => (m ? { ...m, cared_for: v } : m));
    try {
      await base44.entities.FamilyMember.update(id, { cared_for: v });
      queryClient.invalidateQueries({ queryKey: ['familyMembers'] });
      track('action', v ? 'cared for: on' : 'cared for: off');
      const first = String(member?.name || '').split(' ')[0];
      toast(v
        ? { title: `The family helps take care of ${first}`, description: `${first} is in the Care Log now, and ${first}'s appointments are shared with everyone.` }
        : { title: 'Saved', description: `${first} is no longer in the Care Log.` });
    } catch {
      queryClient.setQueryData(['familyMember', id], (m) => (m ? { ...m, cared_for: before } : m));
      toast({ title: "Couldn't save that", description: 'Check your connection and try again.', variant: 'destructive' });
    }
  };

  // Name, relationship and birthday are editable too (Anna, Oct 29 2026: she
  // couldn't put that she's the daughter; Care Log's "add a birthday" also
  // lands here).
  const startEditing = () => {
    setForm({
      name: member?.name || '',
      relationship: /^self$/i.test(String(member?.relationship || '')) ? '' : member?.relationship || '',
      birthdate: member?.birthdate || '',
      other_contact_name: member?.other_contact_name || '',
      other_contact_phone: member?.other_contact_phone || '',
      emergency_contact_name: member?.emergency_contact_name || '',
      emergency_contact_phone: member?.emergency_contact_phone || '',
      school_name: member?.school_name || '',
      school_grade: member?.school_grade || '',
      school_teacher: member?.school_teacher || '',
      school_phone: member?.school_phone || '',
      care_notes: member?.care_notes || '',
    });
    setEditing(true);
  };

  const saveEditing = () => {
    const { relationship, name, ...rest } = form;
    const data = { ...rest, name: String(name || '').trim() || member.name };
    // Your own profile with nothing picked stays "Self" (reads "You").
    if (!isPet(member)) data.relationship = relationship || (member.linked_user_id ? 'Self' : member.relationship || 'Other');
    updateMutation.mutate(data);
  };

  if (isLoading) return (
    <div className="flex items-center justify-center py-20">
      <div className="w-8 h-8 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
    </div>
  );

  if (!member) return (
    <div className="text-center py-20">
      <p className="text-muted-foreground">Family member not found.</p>
      <Link to="/family" className="text-primary hover:underline mt-2 inline-block">Back to Family</Link>
    </div>
  );
  const pet = isPet(member);
  // Who a Legal & financial entry can be about: the people, not pets.
  const people = members.filter((m) => m.is_active !== false && !isPet(m));
  // School only for someone of school age (under 23), or, with no birthday, a
  // child of the family; and always if school info was already filled in.
  const years = member.birthdate ? (Date.now() - Date.parse(member.birthdate)) / (365.25 * 86400e3) : null;
  const showSchool = !pet && (!!(member.school_name || member.school_phone || member.school_grade || member.school_teacher)
    || (years !== null && !Number.isNaN(years) ? years < 23 : !member.linked_user_id && /^(son|daughter|foster child|grandchild)$/i.test(String(member.relationship || ''))));
  // Contacts and Journal were hidden Oct 29 2026 (family members are the
  // contacts).
  const tabs = ['overview', 'info', showSchool && 'school', 'reminders'].filter(Boolean);

  return (
    <div className="pb-24 lg:pb-8">
      <Link to="/family" className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground mb-6 transition-colors">
        <ArrowLeft className="w-4 h-4" /> Back to Family
      </Link>

      {/* Wraps so Edit moves under the name when the text is big, instead of off the screen. */}
      <div className="flex flex-wrap items-center gap-4 mb-8">
        <Avatar className="w-16 h-16">
          <AvatarImage src={member.photo_url} />
          <AvatarFallback className={`${getMemberColorClass(member, members)} text-white text-xl font-bold`}>
            {member.name?.charAt(0)}
          </AvatarFallback>
        </Avatar>
        <div className="flex-1 min-w-[8rem]">
          <h1 className="font-heading text-2xl font-bold">{member.name}</h1>
          <p className="text-muted-foreground">{[relationshipLabel(member, me?.id), member.birthdate && isValid(parseISO(member.birthdate)) ? `Born ${format(parseISO(member.birthdate), 'MMM d, yyyy')}` : ''].filter(Boolean).join(' · ')}</p>
          {/* Their Care Log, for the people the family takes care of and pets (Nov 10 2026). */}
          {(pet || caredForShown(member.cared_for, member.birthdate)) && (
            <Link to={`/care-log?for=${member.id}`} className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 mt-1 mr-3 hover:underline">Care Log</Link>
          )}
          {pet ? null : member.linked_user_id ? (
            <p className="text-xs text-primary font-medium mt-1">{member.linked_user_id === me?.id ? 'This is you' : 'Uses GenCare'}</p>
          ) : (
            <button type="button" onClick={() => setInviteOpen(true)} className="text-xs text-primary font-medium mt-1 text-left hover:underline">Invite {member.name.split(' ')[0]} to GenCare</button>
          )}
          {/* Every pet shares the pet color. */}
          {!pet && <MemberColorPicker
            value={getMemberColorClass(member, members)}
            taken={takenColors(members, member.id)}
            onChange={async (color) => {
              await base44.entities.FamilyMember.update(id, { color });
              queryClient.invalidateQueries({ queryKey: ['familyMember', id] });
              queryClient.invalidateQueries({ queryKey: ['familyMembers'] });
            }}
          />}
        </div>
        {!editing ? (
          <Button variant="outline" onClick={startEditing} className="gap-2 rounded-xl ml-auto">
            <Edit className="w-4 h-4" /> Edit
          </Button>
        ) : (
          <div className="flex gap-2 ml-auto">
            <Button variant="outline" onClick={() => setEditing(false)} className="gap-2 rounded-xl"><X className="w-4 h-4" /> Cancel</Button>
            <Button onClick={saveEditing} disabled={updateMutation.isPending} className="gap-2 rounded-xl">
              <Save className="w-4 h-4" /> Save
            </Button>
          </div>
        )}
      </div>

      {/* Right on the profile, not behind Edit (Anna, Nov 13 2026: "My moms
          profile has no option to mark that she is being cared for"); it
          saves as soon as it's switched. */}
      {!pet && (
        <div className="mb-4">
          <CaredForSwitch name={member.name} checked={caredForShown(member.cared_for, member.birthdate)} onChange={setCaredFor} />
        </div>
      )}

      {editing && (
        <Card className="border-border/50 mb-4">
          <CardContent className="pt-5 grid gap-4 sm:grid-cols-3">
            <div><Label>Name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1" /></div>
            {!pet && (
              <div>
                <Label>Relationship</Label>
                <Select value={form.relationship || undefined} onValueChange={(v) => setForm({ ...form, relationship: v })}>
                  <SelectTrigger className="mt-1"><SelectValue placeholder="Pick one" /></SelectTrigger>
                  <SelectContent>{RELATIONSHIPS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
            <div><Label>{pet ? 'Birthday' : 'Date of birth'}</Label><Input type="date" value={form.birthdate || ''} onChange={(e) => setForm({ ...form, birthdate: e.target.value })} className="mt-1" /></div>
          </CardContent>
        </Card>
      )}

      <InviteModal open={inviteOpen} member={member} onClose={() => { setInviteOpen(false); queryClient.invalidateQueries({ queryKey: ['familyMember', id] }); }} />

      <Tabs defaultValue="overview" className="space-y-4">
        {/* Two rows of three on a phone, so every tab gets room and its whole
            word sits inside the highlight. */}
        <TabsList className={`big-tabs bg-muted rounded-xl w-full h-auto grid ${tabs.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'} gap-1 p-1`}>
          {tabs.map((t) => (
            <TabsTrigger key={t} value={t} className="rounded-lg text-sm py-1.5 px-2 w-full">{TAB_LABELS[t]}</TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="overview">
          <RecentRecordings memberId={id} memberName={member.name} className="mb-4" />
          <Card className="border-border/50">
            <CardHeader>
              <CardTitle className="font-heading flex items-center gap-2"><LayoutDashboard className="w-5 h-5 text-primary" /> {member.name}'s Care Dashboard</CardTitle>
            </CardHeader>
            <CardContent>
              <CareFeed members={members} memberId={id} scope="recent" limit={20} title="Recent Care Activity" />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="info">
          <Card className="border-border/50">
            <CardHeader>
              <CardTitle className="font-heading flex items-center gap-2"><StickyNote className="w-5 h-5 text-amber-500" /> Important info</CardTitle>
            </CardHeader>
            <CardContent>
              {editing ? (
                <Textarea value={form.care_notes} onChange={e => setForm({...form, care_notes: e.target.value})} rows={8} placeholder="Anything the family should know about them: what to pack, what to avoid, how they like things done, where the spare key is…" />
              ) : (
                <p className="text-sm whitespace-pre-wrap">{member.care_notes || <span className="text-muted-foreground">Nothing yet. Tap Edit to add anything the family should know.</span>}</p>
              )}
            </CardContent>
          </Card>
          {/* Legal & financial, behind the family's folder password (moved here
              from the Care Log when it was hidden, Oct 30 2026). */}
          {!pet && <div className="mt-4"><VaultSection person={member} people={people} /></div>}
        </TabsContent>


        {showSchool && <TabsContent value="school">
          <Card className="border-border/50">
            <CardHeader><CardTitle className="font-heading flex items-center gap-2"><School className="w-5 h-5 text-purple-500" /> School Info</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {editing ? (
                <>
                  <div><Label>School Name</Label><Input value={form.school_name} onChange={e => setForm({...form, school_name: e.target.value})} className="mt-1" /></div>
                  <div><Label>School Phone</Label><Input value={form.school_phone || ''} onChange={e => setForm({...form, school_phone: e.target.value})} className="mt-1" /></div>
                  <div><Label>Grade</Label><Input value={form.school_grade} onChange={e => setForm({...form, school_grade: e.target.value})} className="mt-1" /></div>
                  <div><Label>Teacher</Label><Input value={form.school_teacher} onChange={e => setForm({...form, school_teacher: e.target.value})} className="mt-1" /></div>
                </>
              ) : (
                <>
                  <InfoRow label="School" value={member.school_name || 'Not set'} />
                  <InfoRow label="School Phone" value={member.school_phone || 'Not set'} action={<PhoneActions number={member.school_phone} name={member.school_name} />} />
                  <InfoRow label="Grade" value={member.school_grade || 'Not set'} />
                  <InfoRow label="Teacher" value={member.school_teacher || 'Not set'} />
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>}

        <TabsContent value="reminders">
          <Card className="border-border/50">
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="font-heading flex items-center gap-2"><BellRing className="w-5 h-5 text-emerald-500" /> Reminders</CardTitle>
                <Link to="/tasks?tab=reminders" className="text-sm text-primary hover:underline">See all</Link>
              </div>
            </CardHeader>
            <CardContent>
              {reminders.filter(r => r.is_active !== false).length === 0 ? (
                <p className="text-muted-foreground text-sm py-4 text-center">No reminders for {member.name}.</p>
              ) : (
                <div className="space-y-3">
                  {reminders.filter(r => r.is_active !== false).map(r => (
                    <Link key={r.id} to={`/tasks?reminder=${r.id}`} className="block p-3 rounded-xl bg-muted/50 hover:bg-muted">
                      <p className="font-medium">{r.medication_name}</p>
                      <p className="text-sm text-muted-foreground">{[r.dosage, frequencyLabel(r.frequency), Array.isArray(r.times) && r.times.length ? r.times.map(fmtClock).join(', ') : ''].filter(Boolean).join(' · ')}</p>
                    </Link>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

      </Tabs>
    </div>
  );
}

function InfoRow({ label, value, action }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4 py-2 border-b border-border/30 last:border-0">
      <span className="text-sm font-medium text-muted-foreground w-40 flex-shrink-0">{label}</span>
      <span className="text-sm text-foreground flex-1">{value}</span>
      {action}
    </div>
  );
}