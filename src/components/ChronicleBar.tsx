import { Plus } from 'lucide-react';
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

  const ownIdx = groups.findIndex((g) => !g.sharedThread && g.user.id === user.id);
  const otherGroups = groups
    .map((group, idx) => ({ group, idx }))
    .filter((entry) => entry.idx !== ownIdx);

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
            Your story
          </span>
        </div>

        {otherGroups.map(({ group, idx }) => {
          const allViewed =
            group.items.length > 0 && group.items.every((item) => item.hasViewed);
          return (
            <button
              key={group.sharedThread ? `shared-${group.sharedThread.id}` : group.user.id}
              type="button"
              onClick={() => onOpenGroup(idx)}
              className="flex flex-col items-center gap-1.5 shrink-0 w-[72px] group"
            >
              <div
                className={
                  allViewed
                    ? 'p-[2.5px] rounded-full bg-zinc-400/45 dark:bg-zinc-600/60 transition-transform duration-150 group-hover:scale-105'
                    : ''
                }
              >
                <Avatar
                  src={group.user.avatarUrl}
                  name={group.user.displayName}
                  size="lg"
                  ring={!allViewed}
                  ringColor="green"
                  className={
                    allViewed
                      ? 'rounded-full ring-2 ring-[var(--ng-surface)]'
                      : 'transition-transform duration-150 group-hover:scale-105'
                  }
                />
              </div>
              <span
                className={`text-[11px] font-medium truncate w-full text-center ${
                  allViewed ? 'ng-muted' : ''
                }`}
              >
                {group.sharedThread ? group.user.displayName : group.user.username.split('.')[0]}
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
