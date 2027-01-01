import { Lock, Plus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { ChronicleGroup } from '../types';
import { Avatar } from './Avatar';

interface ChronicleBarProps {
  groups: ChronicleGroup[];
  onOpenGroup: (groupIndex: number) => void;
  onAddChronicle: () => void;
}

export function ChronicleBar({ groups, onOpenGroup, onAddChronicle }: ChronicleBarProps) {
  const { user } = useAuth();
  if (!user) return null;

  const ownIdx = groups.findIndex((g) => !g.sharedThread && !g.isSponsored && g.user.id === user.id);
  const otherGroups = groups
    .map((group, idx) => ({ group, idx }))
    .filter((entry) => entry.idx !== ownIdx)
    .sort((a, b) => {
      if (a.group.isSponsored !== b.group.isSponsored) return 0;
      const aViewed = !a.group.isSponsored && a.group.items.length > 0 && a.group.items.every((i) => i.hasViewed) ? 1 : 0;
      const bViewed = !b.group.isSponsored && b.group.items.length > 0 && b.group.items.every((i) => i.hasViewed) ? 1 : 0;
      return aViewed - bViewed;
    });

  return (
    <section
      aria-label="Chronicles"
      className="ng-surface border rounded-2xl px-4 py-4"
    >
      <div className="flex items-start gap-4 overflow-x-auto no-scrollbar">
        {/* Current user: tap ring to view own active Chronicle, tap + badge to add another */}
        <div className="relative flex flex-col items-center gap-1.5 shrink-0 w-[72px] group">
          <div className="relative">
            <button
              type="button"
              onClick={() => (ownIdx >= 0 ? onOpenGroup(ownIdx) : onAddChronicle())}
              aria-label={ownIdx >= 0 ? 'View your Chronicle' : 'Add your Chronicle'}
              className="block transition-transform duration-150 group-hover:scale-105"
            >
              <Avatar
                src={user.avatarUrl}
                name={user.displayName}
                size="lg"
                ring={ownIdx >= 0}
                ringColor="green"
              />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAddChronicle();
              }}
              aria-label="Add another Chronicle"
              className="absolute bottom-0 right-0 w-5 h-5 rounded-full flex items-center justify-center border-2 text-white hover:scale-110 transition-transform"
              style={{
                borderColor: 'var(--ng-surface)',
                backgroundColor: 'var(--ng-brand-blue)',
              }}
            >
              <Plus className="w-3 h-3" strokeWidth={3} />
            </button>
          </div>
          <span className="text-[11px] font-medium ng-muted truncate w-full text-center">
            Your Chronicle
          </span>
        </div>

        {otherGroups.map(({ group, idx }) => {
          const allViewed =
            !group.isSponsored &&
            group.items.length > 0 &&
            group.items.every((item) => item.hasViewed);
          return (
            <button
              key={
                group.isSponsored
                  ? `ad-${group.adId}`
                  : group.sharedThread
                    ? `shared-${group.sharedThread.id}`
                    : group.user.id
              }
              type="button"
              onClick={() => onOpenGroup(idx)}
              className="flex flex-col items-center gap-1.5 shrink-0 w-[72px] group"
            >
              <div className="relative">
                <Avatar
                  src={group.user.avatarUrl}
                  name={group.user.displayName}
                  size="lg"
                  ring
                  ringColor={group.isSponsored || !allViewed ? 'green' : 'muted'}
                  className="transition-transform duration-150 group-hover:scale-105"
                />
                {group.isSponsored && (
                  <span className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 px-1.5 py-px rounded-full bg-amber-500 text-[9px] font-extrabold text-black uppercase tracking-wide shadow">
                    Ad
                  </span>
                )}
                {!group.isSponsored && group.items.some((item) => item.isLocked) && (
                  <span
                    className="absolute -bottom-0.5 right-0 w-5 h-5 rounded-full flex items-center justify-center border-2"
                    title="Time-Capsule Chronicle"
                    style={{
                      backgroundColor: '#0B0D1E',
                      borderColor: '#00D4FF',
                      color: '#00D4FF',
                      boxShadow: '0 0 10px rgba(0,212,255,0.65)',
                    }}
                  >
                    <Lock className="w-2.5 h-2.5" strokeWidth={2.75} />
                  </span>
                )}
              </div>
              <span
                className={`text-[11px] font-medium truncate w-full text-center ${
                  allViewed ? 'ng-muted' : ''
                }`}
              >
                {group.isSponsored
                  ? 'Sponsored'
                  : group.sharedThread
                    ? group.user.displayName
                    : group.user.username.split('.')[0]}
              </span>
            </button>
          );
        })}

        {otherGroups.length === 0 && ownIdx < 0 && (
          <p className="text-xs ng-muted self-center pl-2">
            Share a Chronicle — expires automatically after 24 hours.
          </p>
        )}
      </div>
    </section>
  );
}
