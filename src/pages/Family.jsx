import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { withFamily, useFamily, relationshipLabel, orderMembers, RELATIONSHIPS } from '@/lib/family';
import { Link, useSearchParams } from 'react-router-dom';
import { Users, Plus, School, QrCode, StickyNote, PawPrint, HeartHandshake, ChevronRight } from 'lucide-react';
import InviteModal from '@/components/family/InviteModal';
import MissingNote from '@/components/shared/MissingNote';
import CaredForSwitch, { caredForShown } from '@/components/family/CaredForSwitch';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { motion } from 'framer-motion';

import { getMemberColorClass, isPet } from '@/utils/memberColors';
import { caredFor } from '@/lib/carePrivacy';

const relationships = RELATIONSHIPS;
const EMPTY = { name: '', relationship: '', birthdate: '', care_notes: '' };

export default function Family() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [triedAdd, setTriedAdd] = useState(false);
  const [petMode, setPetMode] = useState(false);
  // ?invite=1 (the welcome chat's "Invite my family") opens the invite right away.
  const [params] = useSearchParams();
  const [inviteOpen, setInviteOpen] = useState(() => params.get('invite') === '1');
  const [inviteFor, setInviteFor] = useState(null);
  const [inviteAfterAdd, setInviteAfterAdd] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const addMissing = !String(form.name || '').trim() ? (petMode ? "Write the pet's name first." : 'Write their name first.')
    : !form.relationship ? 'Pick how they are related first.' : '';
  // One form for people and pets; a pet is a profile with relationship "Pet".
  const openAdd = (pet) => { setPetMode(pet); setForm({ ...EMPTY, relationship: pet ? 'Pet' : '' }); setTriedAdd(false); setDialogOpen(true); };
  const queryClient = useQueryClient();

  const { data: members = [], isLoading } = useQuery({
    queryKey: ['familyMembers'],
    queryFn: () => base44.entities.FamilyMember.list('-created_date'),
  });
  const { me } = useFamily();
  // You, then the other people, then the pets (same order as Home).
  const shown = orderMembers(members, me?.id);
  const peopleShown = shown.filter((m) => !isPet(m));
  const petsShown = shown.filter(isPet);

  // Cared for: saved when they answered, or when the age answers it (under
  // 18); otherwise left for GenCare to work out (CaredForSwitch).
  const toSave = (f) => {
    const { cared_for: answer, ...rest } = f;
    if (isPet(f)) return rest;
    const shown = caredForShown(answer, f.birthdate);
    return typeof answer === 'boolean' || shown ? { ...rest, cared_for: shown } : rest;
  };
  const createMutation = useMutation({
    mutationFn: (data) => base44.entities.FamilyMember.create(withFamily(toSave(data))),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ['familyMembers'] });
      setDialogOpen(false);
      setForm(EMPTY);
      // "Add & invite": the invite is for the profile just made, so when they
      // join with it, this profile becomes theirs.
      if (inviteAfterAdd && created?.id) { setInviteFor(created); setInviteOpen(true); }
      setInviteAfterAdd(false);
    },
  });

  return (
    <div className="pb-24 lg:pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="font-heading text-2xl md:text-3xl font-bold flex items-center gap-3">
            <Users className="w-7 h-7 text-primary" />
            Family Members
          </h1>
          <p className="text-muted-foreground mt-1">Manage your loved ones' profiles and information.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setInviteOpen(true)} data-guide="family-invite" className="rounded-xl gap-2">
            <QrCode className="w-4 h-4" /> Invite
          </Button>
          <Button variant="outline" onClick={() => openAdd(true)} className="rounded-xl gap-2">
            <PawPrint className="w-4 h-4" /> Add Pet
          </Button>
          <Button onClick={() => openAdd(false)} className="rounded-xl gap-2">
            <Plus className="w-4 h-4" /> Add Member
          </Button>
        </div>
      </div>

      {members.length === 0 && !isLoading ? (
        <div className="text-center py-20">
          <Users className="w-16 h-16 mx-auto mb-4 text-muted-foreground/30" />
          <h2 className="font-heading text-xl font-semibold mb-2">No family members yet</h2>
          <p className="text-muted-foreground mb-6">Add your first family member to get started.</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={() => openAdd(false)} className="rounded-xl gap-2">
              <Plus className="w-4 h-4" /> Add Family Member
            </Button>
            <Button variant="outline" onClick={() => openAdd(true)} className="rounded-xl gap-2">
              <PawPrint className="w-4 h-4" /> Add Pet
            </Button>
          </div>
        </div>
      ) : (
        <>
        {[{ key: 'people', title: '', list: peopleShown }, { key: 'pets', title: 'Pets', list: petsShown }].filter((g) => g.list.length).map((g) => (
        <section key={g.key} className="mb-6">
        {g.title && <h2 className="font-heading text-lg font-semibold mb-3 flex items-center gap-2"><PawPrint className="w-5 h-5 text-primary" /> {g.title}</h2>}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {g.list.map((member, i) => {
            // Someone the family takes care of (and every pet) opens on their Care Log
            // (Anna, Nov 16 2026); their profile is a tap away at the bottom of the card.
            const careLog = caredFor(member);
            const details = member.school_name || member.care_notes;
            return (
            <motion.div
              key={member.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
            >
              <div className="bg-card rounded-2xl border border-border/50 hover:shadow-md transition-all">
              <Link to={careLog ? `/care-log?for=${member.id}` : `/family/${member.id}`} className="block p-5">
                <div className={`flex items-center gap-4 ${details ? 'mb-4' : ''}`}>
                  <Avatar className="big-avatar w-14 h-14">
                    <AvatarImage src={member.photo_url} />
                    <AvatarFallback className={`${getMemberColorClass(member, members)} text-white text-lg font-bold`}>
                      {member.name?.charAt(0)}
                    </AvatarFallback>
                  </Avatar>
                  <div>
                    <h3 className="font-semibold text-lg">{member.name}</h3>
                    <p className="text-sm text-muted-foreground">{[relationshipLabel(member, me?.id), member.linked_user_id && member.linked_user_id !== me?.id ? 'On GenCare' : '', !isPet(member) && member.cared_for === true ? 'Family helps care for them' : ''].filter(Boolean).join(' · ')}</p>
                  </div>
                </div>
                {details && <div className="space-y-2 text-sm">
                  {member.school_name && (
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <School className="w-4 h-4" />
                      <span className="truncate">{member.school_name}</span>
                    </div>
                  )}
                  {member.care_notes && (
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <StickyNote className="w-4 h-4 flex-shrink-0" />
                      <span className="truncate">{member.care_notes.split('\n')[0]}</span>
                    </div>
                  )}
                </div>}
              </Link>
              {careLog && (
                <div className="flex items-center justify-between gap-3 border-t border-border/50 px-5 py-2.5 text-sm">
                  <Link to={`/care-log?for=${member.id}`} className="inline-flex items-center gap-1.5 font-medium text-primary"><HeartHandshake className="w-4 h-4" /> Care Log</Link>
                  <Link to={`/family/${member.id}`} className="inline-flex items-center gap-0.5 text-muted-foreground">Profile <ChevronRight className="w-4 h-4" /></Link>
                </div>
              )}
              </div>
            </motion.div>
            );
          })}
        </div>
        </section>
        ))}
        </>
      )}

      <InviteModal open={inviteOpen} member={inviteFor} onClose={() => { setInviteOpen(false); setInviteFor(null); }} />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-heading text-xl">{petMode ? 'Add Pet' : 'Add Family Member'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-2">
            <div>
              <Label>Name *</Label>
              <Input value={form.name} onChange={e => setForm({...form, name: e.target.value})} placeholder={petMode ? "Pet's name" : 'Full name'} className="mt-1" />
            </div>
            {!petMode && <div>
              <Label>Relationship *</Label>
              <Select value={form.relationship} onValueChange={v => setForm({...form, relationship: v})}>
                <SelectTrigger className="mt-1"><SelectValue placeholder="Select relationship" /></SelectTrigger>
                <SelectContent>
                  {relationships.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>}
            <div>
              <Label>{petMode ? 'Birthday' : 'Date of Birth'}</Label>
              <Input type="date" value={form.birthdate} onChange={e => setForm({...form, birthdate: e.target.value})} className="mt-1" />
            </div>
            {!petMode && (
              <CaredForSwitch name={form.name} checked={caredForShown(form.cared_for, form.birthdate)} onChange={(v) => setForm({ ...form, cared_for: v })} />
            )}
            <div>
              <Label>Important info</Label>
              <Textarea value={form.care_notes} onChange={e => setForm({...form, care_notes: e.target.value})} placeholder={petMode ? 'Food, medicine, vet, anything the family should know' : 'Anything the family should know about them'} className="mt-1" />
            </div>
            {!petMode && (
              <p className="text-xs text-muted-foreground">Will they use GenCare on their own phone? Tap Add &amp; Invite: when they join with the invite, this profile becomes theirs.</p>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={() => setDialogOpen(false)}>Cancel</Button>
              {!petMode && (
                <Button
                  variant="outline"
                  className="gap-2"
                  onClick={() => { if (addMissing) { setTriedAdd(true); return; } setInviteAfterAdd(true); createMutation.mutate(form); }}
                  disabled={createMutation.isPending}
                >
                  <QrCode className="w-4 h-4" /> Add &amp; Invite
                </Button>
              )}
              <Button
                onClick={() => { if (addMissing) { setTriedAdd(true); return; } setInviteAfterAdd(false); createMutation.mutate(form); }}
                disabled={createMutation.isPending}
              >
                {createMutation.isPending ? 'Adding...' : petMode ? 'Add Pet' : 'Add Member'}
              </Button>
            </div>
            {/* Says what's missing when tapped (the buttons used to sit pale; Anna, Nov 14 2026). */}
            <MissingNote text={triedAdd ? addMissing : ''} className="-mt-2" />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}