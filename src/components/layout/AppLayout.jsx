import React, { useState, useEffect, useMemo } from 'react';
import { Outlet, Link, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard, Users, CalendarDays,
  BellRing, MessageCircle, Menu, X,
  Heart, LogOut, Settings as SettingsIcon, ChevronDown, Wrench, Mic, LifeBuoy, HeartHandshake, CircleHelp,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { base44 } from '@/api/base44Client';
import QuickCaptureButton from '@/components/shared/QuickCaptureButton';
import { startActivity, track } from '@/lib/activity';
import OneSignalInit from '@/components/shared/OneSignalInit';
import WelcomeDialog from '@/components/onboarding/WelcomeDialog';
import TrialEndingNotice from '@/components/shared/TrialEndingNotice';
import AppTour from '@/components/onboarding/AppTour';
import AiConsentDialog from '@/components/shared/AiConsentDialog';
import AlarmAsk from '@/components/shared/AlarmAsk';
import GuideOverlay from '@/components/help/GuideOverlay';
import RecordingBar from '@/components/shared/RecordingBar';
import AppUpdateCard from '@/components/shared/AppUpdateCard';
import NotificationsOffBanner from '@/components/shared/NotificationsOffBanner';
import PullToRefresh from '@/components/shared/PullToRefresh';
import FamilyGate from '@/components/family/FamilyGate';
import { FamilyProvider, useFamily } from '@/lib/family';
import { syncOnOpen } from '@/lib/calendarSync';
import { useUnreadMessages } from '@/lib/messages';
import { isNativeApp, plugin, waitForPlugin } from '@/lib/phone';
import { setupWidgets } from '@/lib/widgets';
import SignOutDialog from '@/components/shared/SignOutDialog';

function buildNavStructure(members, canRecord, unread = 0) {
  return [
    // Called Home, like the bottom bar (it said Dashboard; Nov 18 2026).
    { type: 'link', path: '/', icon: LayoutDashboard, label: 'Home' },
    { type: 'group', label: 'Family', icon: Users, children: [
      { path: '/messages', icon: MessageCircle, label: 'Feed', badge: unread },
      { path: '/calendar', icon: CalendarDays, label: 'Calendar' },
      // Family last (Anna, Nov 10 2026), here and in the bottom bar.
      { path: '/family', icon: Users, label: 'Family Members' },
    ]},
    { type: 'group', label: 'Tools', icon: Wrench, children: [
      // To-do and reminders are one page, called Reminders (Anna, Nov 14 2026).
      { path: '/tasks', icon: BellRing, label: 'Reminders' },
      // Back Nov 10 2026, for the people the family takes care of.
      { path: '/care-log', icon: HeartHandshake, label: 'Care Log' },
      // Recording and what's recorded, in one place (Anna, Nov 23 2026: one
      // item, not Record Notes and Recordings). The page is /notes too.
      { path: '/recordings', icon: Mic, label: 'Recordings' },
    ]},
    // Wellness and Care Log hidden Oct 30 2026 (Anna: not worth using yet);
    // their pages are kept in the code. Legal & financial moved to each
    // person's profile (Info).
    { type: 'link', path: '/resources', icon: LifeBuoy, label: 'Resources' },
    // How to do the everyday things (Anna, Nov 18 2026: for the older generations).
    { type: 'link', path: '/help', icon: CircleHelp, label: 'Help' },
    { type: 'link', path: '/settings', icon: SettingsIcon, label: 'Settings' },
  ];
}

const mobileBottomNav = [
  { path: '/', icon: LayoutDashboard, label: 'Home' },
  // To-do and reminders are one page, called Reminders (Anna, Nov 14 2026).
      { path: '/tasks', icon: BellRing, label: 'Reminders' },
  { path: '/calendar', icon: CalendarDays, label: 'Calendar' },
  { path: '/messages', icon: MessageCircle, label: 'Feed', unread: true },
  // Family at the end (Anna, Nov 10 2026).
  { path: '/family', icon: Users, label: 'Family' },
];

function NavList({ items, expandedGroups, toggleGroup, onNavigate }) {
  const location = useLocation();
  return items.map(item => {
    if (item.type === 'link') {
      const isActive = location.pathname === item.path;
      return (
        <Link
          key={item.path}
          to={item.path}
          onClick={onNavigate}
          data-guide={`menu-${item.path === '/' ? 'home' : item.path.slice(1)}`}
          className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all duration-200 ${
            isActive 
              ? 'bg-primary text-primary-foreground shadow-md' 
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
        >
          <item.icon className="w-5 h-5" />
          {item.label}
        </Link>
      );
    }
    const isExpanded = expandedGroups[item.label];
    const hasActiveChild = item.children.some(child => 
      location.pathname === child.path || location.pathname.startsWith(child.path + '/')
    );
    return (
      <div key={item.label}>
        <button
          onClick={() => toggleGroup(item.label)}
          className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all w-full ${
            hasActiveChild
              ? 'text-primary' 
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
        >
          <item.icon className="w-5 h-5" />
          <span className="flex-1 text-left">{item.label}</span>
          <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`} />
        </button>
        {isExpanded && (
          <div className="ml-4 mt-1 mb-1 space-y-0.5 border-l border-border pl-2">
            {item.children.map(child => {
              const isActive = location.pathname === child.path || location.pathname.startsWith(child.path + '/')
                || (child.path === '/recordings' && location.pathname === '/notes');
              return (
                <Link
                  key={child.path}
                  to={child.path}
                  onClick={onNavigate}
                  data-guide={`menu-${child.path.slice(1)}`}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all ${
                    isActive 
                      ? 'bg-primary/10 text-primary font-medium' 
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  }`}
                >
                  <child.icon className="w-4 h-4" />
                  <span className="flex-1">{child.label}</span>
                  {child.badge > 0 && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-primary-foreground text-[0.6875rem] font-semibold flex items-center justify-center">{child.badge > 99 ? '99+' : child.badge}</span>}
                </Link>
              );
            })}
          </div>
        )}
      </div>
    );
  });
}

export default function AppLayout() {
  return (
    <FamilyProvider>
      <FamilyGate>
        <AppShell />
      </FamilyGate>
    </FamilyProvider>
  );
}

function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { me, refresh: refreshFamily } = useFamily();
  const queryClient = useQueryClient();
  const [currentUser, setCurrentUser] = useState(null);
  const [expandedGroups, setExpandedGroups] = useState({ Family: true, Tools: true });
  const [canRecord, setCanRecord] = useState(() => !!plugin('RecorderBridge'));

  const { data: members = [] } = useQuery({
    queryKey: ['familyMembers'],
    queryFn: () => base44.entities.FamilyMember.list('-created_date'),
  });

  // Nothing counts as unread while the Feed is on screen.
  const unreadCount = useUnreadMessages(me);
  const unread = location.pathname === '/messages' ? 0 : unreadCount;
  const navStructure = useMemo(() => buildNavStructure(members, canRecord, unread), [members, canRecord, unread]);

  useEffect(() => { base44.auth.me().then(u => setCurrentUser(u)).catch(() => {}); }, []);

  // Record keeping: the session, then each screen opened (path only).
  useEffect(() => { if (me?.id) startActivity(me); }, [me?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { track('screen', location.pathname); }, [location.pathname]);
  // A page opens at its top (Nov 16 2026: tapping someone low on the Family
  // list opened their Care Log partway down). Back keeps where you were. Only
  // a new page: a page changing its own ?date= and such stays put.
  const navigationType = useNavigationType();
  useEffect(() => {
    if (navigationType !== 'POP') window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // Record Notes only exists on app builds with the recorder.
  useEffect(() => {
    if (canRecord || !isNativeApp()) return;
    waitForPlugin('RecorderBridge', 10000).then((p) => { if (p) setCanRecord(true); });
  }, [canRecord]);

  // Phone calendars: tell the phone what to watch, and sync on every open / return.
  useEffect(() => {
    if (!me) return undefined;
    syncOnOpen(me);
    setupWidgets(me);
    const onVisible = () => { if (document.visibilityState === 'visible') syncOnOpen(me); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [me]);

  // Android back button: go back in the app, or close the menu; leave the app
  // only from the home screen (the @capacitor/app plugin owns the button).
  useEffect(() => {
    if (!isNativeApp()) return undefined;
    let handle = null;
    (async () => {
      const App = await waitForPlugin('App', 8000);
      if (!App?.addListener) return;
      handle = await App.addListener('backButton', () => {
        if (mobileOpen) { setMobileOpen(false); return; }
        if (window.location.pathname === '/' || window.history.length <= 1) App.exitApp?.();
        else navigate(-1);
      });
    })();
    return () => { handle?.remove?.(); };
  }, [mobileOpen, navigate]);

  // Auto-expand group containing the active route
  useEffect(() => {
    setExpandedGroups(prev => {
      const next = { ...prev };
      navStructure.forEach(item => {
        if (item.type === 'group') {
          const hasActive = item.children.some(child => 
            location.pathname === child.path || location.pathname.startsWith(child.path + '/')
          );
          if (hasActive) next[item.label] = true;
        }
      });
      return next;
    });
  }, [location.pathname, navStructure]);

  const toggleGroup = (label) => setExpandedGroups(prev => ({ ...prev, [label]: !prev[label] }));

  return (
    <div className="min-h-screen bg-background flex overflow-x-hidden">
      {currentUser && <OneSignalInit user={currentUser} />}
      {currentUser && <WelcomeDialog user={currentUser} />}
      {currentUser && <TrialEndingNotice />}
      {currentUser && <AppTour user={currentUser} />}
      {currentUser && <AiConsentDialog user={currentUser} />}
      {currentUser && <AlarmAsk user={currentUser} />}
      <GuideOverlay />
      <SignOutDialog open={signingOut} onClose={() => setSigningOut(false)} />

      {/* Header (GenCare is a phone app only; Base44's computer sidebar is gone) */}
      <div className="app-header fixed top-0 left-0 right-0 bg-card border-b border-border z-40">
      <div className="h-16 flex items-center justify-between px-4">
        <Link to="/" className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center">
            <Heart className="w-4 h-4 text-primary-foreground" />
          </div>
          <span className="font-heading text-lg font-bold">GenCare</span>
        </Link>
        <Button variant="ghost" size="icon" onClick={() => setMobileOpen(!mobileOpen)} data-guide="menu" aria-label={mobileOpen ? 'Close the menu' : 'Menu'}>
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </Button>
      </div>
      <RecordingBar />
      </div>

      {/* Menu */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 bg-black/50" onClick={() => setMobileOpen(false)}>
          <div className="app-menu absolute left-0 top-0 bottom-0 w-72 bg-card shadow-xl p-4 overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 p-4 mb-4">
              <div className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center">
                <Heart className="w-5 h-5 text-primary-foreground" />
              </div>
              <div>
                <h1 className="font-heading text-xl font-bold">GenCare</h1>
                <p className="text-xs text-muted-foreground">Family Care Hub</p>
              </div>
            </div>
            <nav className="space-y-1">
              <NavList items={navStructure} expandedGroups={expandedGroups} toggleGroup={toggleGroup} onNavigate={() => setMobileOpen(false)} />
            </nav>
            {/* The way out (Anna, Oct 29 2026: it was hard to find). */}
            <button
              onClick={() => { setMobileOpen(false); setSigningOut(true); }}
              className="mt-4 pt-4 border-t border-border flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground w-full transition-all"
            >
              <LogOut className="w-5 h-5" />
              Sign Out
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 pt-16 min-h-screen min-w-0 overflow-x-hidden">
        <AppUpdateCard />
        <NotificationsOffBanner />
        <PullToRefresh onRefresh={async () => { await Promise.all([queryClient.invalidateQueries(), refreshFamily()]); }}>
          {/* Room at the bottom so the round + button never sits on the last thing on a page. */}
          <div className="app-page p-4 pb-20 lg:pb-4 w-full">
            <Outlet />
          </div>
        </PullToRefresh>
      </main>

      {/* Bottom nav */}
      {/* Five even spots; the words grow with the text size but stop at 13px so all five fit in Big text mode. */}
      <div className="app-bottom-nav fixed bottom-0 left-0 right-0 bg-card border-t border-border flex justify-around py-2 px-1 z-40">
        {mobileBottomNav.map(item => {
          const isActive = location.pathname === item.path || location.pathname.startsWith(item.path + '/');
          return (
            <Link
              key={item.path}
              to={item.path}
              data-guide={`nav-${item.path === '/' ? 'home' : item.path.slice(1)}`}
              // Calendar tapped while on the Calendar: back up to the month, like
              // "Back to calendar" (Anna, Nov 17 2026), keeping the day picked.
              onClick={item.path === '/calendar' && location.pathname === '/calendar' ? (e) => { e.preventDefault(); window.dispatchEvent(new Event('gencare:calendar-top')); } : undefined}
              className={`flex-1 min-w-0 flex flex-col items-center gap-1 px-0.5 py-1.5 rounded-lg text-xs transition-all ${
                isActive ? 'text-primary' : 'text-muted-foreground'
              }`}
            >
              <span className="relative">
                <item.icon className="w-5 h-5" />
                {item.unread && unread > 0 && <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-primary text-primary-foreground text-[0.625rem] font-semibold flex items-center justify-center">{unread > 99 ? '99+' : unread}</span>}
              </span>
              <span className="text-[min(0.625rem,13px)] max-w-full truncate">{item.label}</span>
            </Link>
          );
        })}
      </div>

      {/* Not on the plan screen, where it would sit on the Terms and Privacy links. */}
      {/* Nor on the Help chat, where it would sit on the Ask button. */}
      {location.pathname !== '/subscribe' && location.pathname !== '/help/ask' && <QuickCaptureButton />}
    </div>
  );
}